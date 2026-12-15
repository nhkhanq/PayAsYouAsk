// A real Word file (.docx) built in the browser from an answer: nothing is sent anywhere and
// nothing more is paid. `docx` (MIT, decision written here as the rules ask) is the standard
// writer for OOXML; it is loaded only when a file is asked for, so the app itself stays light.
import type { IRunOptions } from "docx";
import type { Block, Inline } from "#src/shared/documents/markdown-blocks.ts";

export type DocumentInput = {
  readonly title: string;
  /** A short line under the title, such as the date. */
  readonly subtitle?: string;
  readonly blocks: readonly Block[];
};

const FONT = "Times New Roman";
const BODY_HALF_POINTS = 26;
const ORDERED_REFERENCE = "ordered";

const subtitleRun = (text: string): IRunOptions => ({ text, italics: true });

export async function buildDocx(input: DocumentInput): Promise<Blob> {
  const docx = await import("docx");
  const {
    AlignmentType,
    BorderStyle,
    Document,
    Footer,
    HeadingLevel,
    LevelFormat,
    Packer,
    PageNumber,
    Paragraph,
    ShadingType,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
  } = docx;

  const runsOf = (inlines: readonly Inline[], isBold = false): InstanceType<typeof TextRun>[] =>
    inlines.map((inline) => {
      const options: IRunOptions = {
        text: inline.text,
        bold: isBold || inline.bold === true,
        italics: inline.italic === true,
        ...(inline.code === true ? { font: "Courier New" } : {}),
      };
      return new TextRun(options);
    });

  const headingOf = {
    1: HeadingLevel.HEADING_1,
    2: HeadingLevel.HEADING_2,
    3: HeadingLevel.HEADING_3,
  } as const;

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(input.title)] }),
  ];
  if (input.subtitle !== undefined) {
    children.push(new Paragraph({ children: [new TextRun(subtitleRun(input.subtitle))] }));
  }

  let listInstance = 0;
  for (const block of input.blocks) {
    switch (block.kind) {
      case "heading":
        children.push(
          new Paragraph({ heading: headingOf[block.level], children: runsOf(block.inlines) }),
        );
        break;
      case "paragraph":
        children.push(new Paragraph({ children: runsOf(block.inlines) }));
        break;
      case "list":
        listInstance += 1;
        for (const item of block.items) {
          children.push(
            block.isOrdered
              ? new Paragraph({
                  children: runsOf(item),
                  numbering: { reference: ORDERED_REFERENCE, level: 0, instance: listInstance },
                })
              : new Paragraph({ children: runsOf(item), bullet: { level: 0 } }),
          );
        }
        break;
      case "table": {
        const cell = (inlines: readonly Inline[], isHeader: boolean) =>
          new TableCell({
            children: [new Paragraph({ children: runsOf(inlines, isHeader) })],
            ...(isHeader
              ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: "D9E2F3" } }
              : {}),
          });
        const width = Math.max(block.header.length, ...block.rows.map((row) => row.length));
        const padded = (row: readonly (readonly Inline[])[]): (readonly Inline[])[] =>
          Array.from({ length: width }, (_, at) => row[at] ?? []);
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: padded(block.header).map((inlines) => cell(inlines, true)),
              }),
              ...block.rows.map(
                (row) =>
                  new TableRow({ children: padded(row).map((inlines) => cell(inlines, false)) }),
              ),
            ],
          }),
          new Paragraph({ children: [] }),
        );
        break;
      }
      case "code":
        children.push(
          new Paragraph({
            shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" },
            children: block.text
              .split("\n")
              .map(
                (line, at) =>
                  new TextRun({ text: line, font: "Courier New", break: at > 0 ? 1 : 0 }),
              ),
          }),
        );
        break;
      case "rule":
        children.push(
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "999999", space: 1 } },
            children: [],
          }),
        );
        break;
    }
  }

  const document = new Document({
    title: input.title,
    styles: { default: { document: { run: { font: FONT, size: BODY_HALF_POINTS } } } },
    numbering: {
      config: [
        {
          reference: ORDERED_REFERENCE,
          levels: [
            {
              level: 0,
              format: LevelFormat.DECIMAL,
              text: "%1.",
              alignment: AlignmentType.START,
              style: { paragraph: { indent: { left: 720, hanging: 360 } } },
            },
          ],
        },
      ],
    },
    sections: [
      {
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ children: [PageNumber.CURRENT] })],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });
  return Packer.toBlob(document);
}

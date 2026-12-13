import { describe, expect, it } from "vitest";
import {
  documentTitleOf,
  fileNameOf,
  parseInlines,
  parseMarkdown,
} from "#src/documents/markdown-blocks.ts";

describe("parseMarkdown", () => {
  it("reads headings, paragraphs, lists, a table, code and a rule", () => {
    const blocks = parseMarkdown(
      [
        "# Báo cáo",
        "## 1. Tổng quan",
        "Một **đoạn** văn",
        "nối dòng.",
        "",
        "- một",
        "- hai",
        "1. đầu",
        "2. sau",
        "",
        "| Hạng mục | Số |",
        "|---|---:|",
        "| OLT | 24 |",
        "```",
        "const a = 1;",
        "```",
        "---",
      ].join("\n"),
    );
    expect(blocks.map((block) => block.kind)).toEqual([
      "heading",
      "heading",
      "paragraph",
      "list",
      "list",
      "table",
      "code",
      "rule",
    ]);
    expect(blocks[2]).toEqual({
      kind: "paragraph",
      inlines: [{ text: "Một " }, { text: "đoạn", bold: true }, { text: " văn nối dòng." }],
    });
    expect(blocks[4]).toMatchObject({ kind: "list", isOrdered: true });
    expect(blocks[5]).toEqual({
      kind: "table",
      header: [[{ text: "Hạng mục" }], [{ text: "Số" }]],
      rows: [[[{ text: "OLT" }], [{ text: "24" }]]],
    });
    expect(blocks[6]).toEqual({ kind: "code", text: "const a = 1;" });
  });

  it("keeps text it does not understand as plain text, so nothing is lost", () => {
    expect(parseInlines("a * b ** c")).toEqual([{ text: "a * b ** c" }]);
    expect(parseMarkdown("| not a table")).toEqual([
      { kind: "paragraph", inlines: [{ text: "| not a table" }] },
    ]);
  });
});

describe("file names and titles", () => {
  it("makes a safe file name from a Vietnamese title", () => {
    expect(fileNameOf("Báo cáo về Fiber Network: đánh giá", "docx")).toBe(
      "Bao-cao-ve-Fiber-Network-danh-gia.docx",
    );
    expect(fileNameOf("???", "pdf")).toBe("document.pdf");
  });

  it("cuts a long prompt at a word for the title", () => {
    const title = documentTitleOf(`${"word ".repeat(40)}\nsecond line`);
    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(81);
  });
});

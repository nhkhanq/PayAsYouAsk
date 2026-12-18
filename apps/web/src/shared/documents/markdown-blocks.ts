// Anything not understood stays as plain text, so no part of an answer is lost.
export type Inline = {
  readonly text: string;
  readonly bold?: true;
  readonly italic?: true;
  readonly code?: true;
};

export type Block =
  | { readonly kind: "heading"; readonly level: 1 | 2 | 3; readonly inlines: readonly Inline[] }
  | { readonly kind: "paragraph"; readonly inlines: readonly Inline[] }
  | {
      readonly kind: "list";
      readonly isOrdered: boolean;
      readonly items: readonly (readonly Inline[])[];
    }
  | {
      readonly kind: "table";
      readonly header: readonly (readonly Inline[])[];
      readonly rows: readonly (readonly (readonly Inline[])[])[];
    }
  | { readonly kind: "code"; readonly text: string; readonly language?: string }
  | { readonly kind: "rule" };

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const BULLET = /^\s*[-*+•]\s+(.*)$/;
const ORDERED = /^\s*\d{1,3}[.)]\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const INLINE = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/;

export function parseInlines(text: string): Inline[] {
  const inlines: Inline[] = [];
  for (const part of text.split(INLINE)) {
    if (part === "") continue;
    if (/^\*\*[^*]+\*\*$/.test(part) || /^__[^_]+__$/.test(part)) {
      inlines.push({ text: part.slice(2, -2), bold: true });
    } else if (/^`[^`]+`$/.test(part)) {
      inlines.push({ text: part.slice(1, -1), code: true });
    } else if (/^\*[^*\s][^*]*\*$/.test(part) || /^_[^_\s][^_]*_$/.test(part)) {
      inlines.push({ text: part.slice(1, -1), italic: true });
    } else {
      inlines.push({ text: part });
    }
  }
  return inlines;
}

const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

const isTableRow = (line: string | undefined): boolean =>
  line !== undefined && line.trim().startsWith("|") && line.includes("|", 1);

const startsBlock = (line: string, next: string | undefined): boolean =>
  FENCE.test(line) ||
  HEADING.test(line) ||
  RULE.test(line) ||
  BULLET.test(line) ||
  ORDERED.test(line) ||
  (isTableRow(line) && TABLE_DIVIDER.test(next ?? ""));

// A blank line between items keeps one list, so its numbers run on.
function nextItemAfterBlank(
  lines: readonly string[],
  at: number,
  pattern: RegExp,
): number | undefined {
  let next = at + 1;
  while (next < lines.length && (lines[next] ?? "").trim() === "") next += 1;
  return pattern.test(lines[next] ?? "") ? next : undefined;
}

function readList(
  lines: readonly string[],
  start: number,
  pattern: RegExp,
): { readonly items: string[]; readonly next: number } {
  let at = start;
  const items: string[] = [];
  while (at < lines.length) {
    const current = lines[at] ?? "";
    const item = pattern.exec(current);
    if (item !== null) {
      items.push(item[1] ?? "");
      at += 1;
      continue;
    }
    if (current.trim() === "") {
      const next = nextItemAfterBlank(lines, at, pattern);
      if (next === undefined) break;
      at = next;
      continue;
    }
    if (startsBlock(current, lines[at + 1])) break;
    items[items.length - 1] = `${items.at(-1) ?? ""} ${current.trim()}`;
    at += 1;
  }
  return { items, next: at };
}

export function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = (): void => {
    if (paragraph.length === 0) return;
    blocks.push({ kind: "paragraph", inlines: parseInlines(paragraph.join(" ")) });
    paragraph = [];
  };

  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at] ?? "";
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (FENCE.test(line)) {
      flush();
      const language = /^\s*(?:```|~~~)\s*([\w-]+)/.exec(line)?.[1]?.toLowerCase();
      const code: string[] = [];
      at += 1;
      while (at < lines.length && !FENCE.test(lines[at] ?? "")) {
        code.push(lines[at] ?? "");
        at += 1;
      }
      blocks.push({
        kind: "code",
        text: code.join("\n"),
        ...(language === undefined ? {} : { language }),
      });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      flush();
      const level = Math.min(3, heading[1]?.length ?? 1) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, inlines: parseInlines(heading[2] ?? "") });
      continue;
    }
    if (RULE.test(line)) {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    if (isTableRow(line) && TABLE_DIVIDER.test(lines[at + 1] ?? "")) {
      flush();
      const header = cellsOf(line).map(parseInlines);
      const rows: Inline[][][] = [];
      at += 2;
      while (isTableRow(lines[at])) {
        rows.push(cellsOf(lines[at] ?? "").map(parseInlines));
        at += 1;
      }
      at -= 1;
      blocks.push({ kind: "table", header, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    const ordered = bullet === null ? ORDERED.exec(line) : null;
    if (bullet !== null || ordered !== null) {
      flush();
      const isOrdered = ordered !== null;
      const pattern = isOrdered ? ORDERED : BULLET;
      const { items, next } = readList(lines, at, pattern);
      at = next;
      at -= 1;
      blocks.push({ kind: "list", isOrdered, items: items.map(parseInlines) });
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

export const plainText = (inlines: readonly Inline[]): string =>
  inlines.map((inline) => inline.text).join("");

export function fileNameOf(title: string, extension: string): string {
  const base = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${base === "" ? "document" : base}.${extension}`;
}

const TITLE_MAX_LENGTH = 80;

export function documentTitleOf(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  if (line.length <= TITLE_MAX_LENGTH) return line === "" ? "PayAsYouAsk" : line;
  const cut = line.slice(0, TITLE_MAX_LENGTH);
  const space = cut.lastIndexOf(" ");
  return `${space > 40 ? cut.slice(0, space) : cut}…`;
}

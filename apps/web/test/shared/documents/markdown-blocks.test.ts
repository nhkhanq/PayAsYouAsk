import { describe, expect, it } from "vitest";
import {
  documentTitleOf,
  fileNameOf,
  parseInlines,
  parseMarkdown,
} from "#src/shared/documents/markdown-blocks.ts";

describe("parseMarkdown", () => {
  it("keeps one numbered list across blank lines, so its numbers run on", () => {
    const blocks = parseMarkdown("1. **One**: a\n\n2. Two\n\n3. Three\n\nAfter");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ kind: "list", isOrdered: true });
    expect(blocks[0]?.kind === "list" ? blocks[0].items : []).toHaveLength(3);
    expect(blocks[1]).toMatchObject({ kind: "paragraph" });
  });

  it("adds a line that runs on from an item to that item", () => {
    const blocks = parseMarkdown("1. (A) climbing\n(B) cleaning\n- other");
    expect(blocks).toHaveLength(2);
    const first = blocks[0];
    expect(
      first?.kind === "list"
        ? first.items.map((item) => item.map((part) => part.text).join(""))
        : [],
    ).toEqual(["(A) climbing (B) cleaning"]);
    expect(blocks[1]).toMatchObject({ kind: "list", isOrdered: false });
  });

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

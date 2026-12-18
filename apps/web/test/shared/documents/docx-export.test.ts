import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { buildDocx } from "#src/shared/documents/docx-export.ts";
import { parseMarkdown } from "#src/shared/documents/markdown-blocks.ts";

describe("buildDocx", () => {
  it("writes a real Word file with the title, the sections and the table", async () => {
    const blob = await buildDocx({
      title: "Báo cáo Fiber",
      subtitle: "13/12/2026",
      blocks: parseMarkdown(
        "## Tổng quan\nKênh **thanh toán**.\n\n- một\n1. hai\n\n| A | B |\n|---|---|\n| 1 | 2 |",
      ),
    });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files)).toContain("word/document.xml");
    const xml = strFromU8(files["word/document.xml"] ?? new Uint8Array());
    expect(xml).toContain("Báo cáo Fiber");
    expect(xml).toContain("Tổng quan");
    expect(xml).toContain("thanh toán");
    expect(xml).toContain("<w:tbl>");
  });
});

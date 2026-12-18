import { describe, expect, it } from "vitest";
import { parseMarkdown } from "#src/shared/documents/markdown-blocks.ts";
import { documentHtml } from "#src/shared/documents/print-export.ts";

describe("documentHtml", () => {
  it("escapes every text, so an answer can never add markup or script", () => {
    const html = documentHtml({
      title: "<img src=x onerror=alert(1)>",
      blocks: parseMarkdown('Hi <script>alert("x")</script>\n\n| <b>a</b> |\n|---|\n| "q" |'),
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&quot;q&quot;");
  });

  it("lays out headings one level below the title", () => {
    expect(documentHtml({ title: "T", blocks: parseMarkdown("## Part") })).toBe(
      "<h1>T</h1><h3>Part</h3>",
    );
  });
});

// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MarkdownView } from "#src/components/markdown-view.tsx";

describe("MarkdownView", () => {
  it("shows bold, lists and headings as formatting, not as asterisks", () => {
    const html = renderToStaticMarkup(
      <MarkdownView markdown={"## Why\n\n1. **Virtual DOM**: fast\n\n2. Ecosystem"} />,
    );
    expect(html).toContain("<strong>Virtual DOM</strong>");
    expect(html).toContain("<ol");
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).not.toContain("**");
  });

  it("keeps markup an answer writes as plain text", () => {
    const html = renderToStaticMarkup(
      <MarkdownView markdown={'<img src=x onerror="alert(1)"> **<script>x</script>**'} />,
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

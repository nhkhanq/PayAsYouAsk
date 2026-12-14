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

describe("MarkdownView: charts", () => {
  const block = (json: string): string => `Fees by day:\n\n\`\`\`chart\n${json}\n\`\`\``;

  it("draws a chart block it can read, one bar per value", () => {
    const html = renderToStaticMarkup(
      <MarkdownView
        markdown={block(
          '{"type":"bar","title":"Fees","labels":["Mon","Tue"],"series":[{"name":"CKB","values":[3,7]}]}',
        )}
      />,
    );
    expect(html).toContain('data-chart="bar"');
    expect(html.match(/<rect/g)).toHaveLength(2);
    expect(html).toContain("Fees");
  });

  it("shows a chart block it cannot read as plain text", () => {
    const html = renderToStaticMarkup(<MarkdownView markdown={block('{"type":"pie"}')} />);
    expect(html).not.toContain("data-chart");
    expect(html).toContain("<pre");
  });
});

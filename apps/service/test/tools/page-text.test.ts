import { describe, expect, it } from "vitest";
import { decodeEntities, htmlText, pageText, textBetweenTags } from "#src/tools/page-text.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("htmlText", () => {
  it("keeps the title and the visible text, without scripts, styles or comments", () => {
    const { title, text } = htmlText(
      "<html><head><title> A  page </title><style>p{color:red}</style></head>" +
        "<body><script>steal()</script><!-- hidden --><h1>Heading</h1><p>First <b>bold</b></p>" +
        "<noscript>no js</noscript><p>Second</p></body></html>",
    );
    expect(title).toBe("A page");
    expect(text).not.toMatch(/steal|color|hidden|no js|A {2}page/);
    expect(text).toMatch(/Heading\s*\n[\s\S]*First\s+bold[\s\S]*\n[\s\S]*Second/);
  });
});

describe("textBetweenTags", () => {
  it("drops an unseen tag's content whatever its case, and keeps what only looks like its end", () => {
    expect(textBetweenTags("a<SCRIPT x>b</scripts>c</Script >d")).toBe("a d");
  });

  it("drops the rest after a comment or an unseen tag that never closes", () => {
    expect(textBetweenTags("a<!-- b <p>c")).toBe("a ");
    expect(textBetweenTags("a<script>b <p>c")).toBe("a ");
    expect(textBetweenTags("a<!-->b")).toBe("a b");
  });

  it("keeps a lone < as text", () => {
    expect(textBetweenTags("1 < 2")).toBe("1 < 2");
  });

  it.each(["<", "<p ", "<!--", "<script>", "<script>a</scripts>", "</", "<title>"])(
    "reads megabytes of %j without stalling",
    (unit) => {
      const html = unit.repeat(Math.ceil((2 * 1024 * 1024) / unit.length));
      const startedAt = performance.now();
      htmlText(html);
      expect(performance.now() - startedAt).toBeLessThan(2000);
    },
  );
});

describe("decodeEntities", () => {
  it("decodes named and numeric entities and leaves unknown ones", () => {
    expect(decodeEntities("a &amp; b &lt;c&gt; &#233; &#x1F600; &bogus; &#xD800;")).toBe(
      "a & b <c> é \u{1F600} &bogus; &#xD800;",
    );
  });
});

describe("pageText", () => {
  it("reads HTML into tidy lines", () => {
    const read = pageText(bytes("<p>One&nbsp;&nbsp;two</p>\n\n\n\n<p>  three </p>"), "text/html");
    expect(read).toEqual({
      title: undefined,
      text: "One two\n\nthree",
      isTextual: true,
      isCut: false,
    });
  });

  it("reads JSON and plain text as they are", () => {
    expect(pageText(bytes('{"a": 1}'), "application/json").text).toBe('{"a": 1}');
    expect(pageText(bytes("<b>not html</b>"), "text/plain").text).toBe("<b>not html</b>");
  });

  it("gives no text for a page that is not text", () => {
    expect(pageText(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png")).toEqual({
      title: undefined,
      text: "",
      isTextual: false,
      isCut: false,
    });
  });

  it("cuts the text at the limit and says so", () => {
    const read = pageText(bytes("y".repeat(50)), "text/plain", 10);
    expect(read.text).toBe("y".repeat(10));
    expect(read.isCut).toBe(true);
  });

  it("decodes the charset the page names, and UTF-8 for one it does not know", () => {
    expect(
      pageText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), "text/plain; charset=iso-8859-1").text,
    ).toBe("café");
    expect(pageText(bytes("café"), "text/plain; charset=made-up").text).toBe("café");
  });
});

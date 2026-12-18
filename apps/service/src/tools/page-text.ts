// A rough reading of the page, not a browser's rendering.
export const PAGE_TEXT_MAX_CHARS = 20_000;

export type PageText = {
  readonly title: string | undefined;
  readonly text: string;
  readonly isTextual: boolean;
  readonly isCut: boolean;
};

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  copy: "©",
  reg: "®",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
};

function codePointText(codePoint: number, whole: string): string {
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return whole;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return whole;
  return String.fromCodePoint(codePoint);
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      return codePointText(Number.parseInt(body.slice(2), 16), whole);
    }
    if (body.startsWith("#")) return codePointText(Number.parseInt(body.slice(1), 10), whole);
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const BLOCK_TAGS: ReadonlySet<string> = new Set(
  (
    "p div br li ul ol h1 h2 h3 h4 h5 h6 tr table section article header footer nav main aside " +
    "blockquote pre hr dt dd"
  ).split(" "),
);
const UNSEEN_TAGS: ReadonlySet<string> = new Set(
  "script style noscript template svg head title".split(" "),
);

const TAG_NAME = /^<(\/?)([a-z][a-z0-9]*)/i;
const TAG_NAME_MAX_CHARS = 32;

// Same length as the text, so an index in one is an index in the other.
const asciiLower = (text: string): string =>
  text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** Where `</name>` ends, searching from `from`; the end of the text when it never closes. */
function closingTagEnd(html: string, lower: string, name: string, from: number): number {
  const closer = `</${name}`;
  for (let at = lower.indexOf(closer, from); at !== -1; at = lower.indexOf(closer, at + 1)) {
    if (/[a-z0-9]/.test(lower.charAt(at + closer.length))) continue;
    const end = html.indexOf(">", at);
    return end === -1 ? html.length : end + 1;
  }
  return html.length;
}

/**
 * The text between the tags, without the content of `unseen` ones. One pass: anyone can send the
 * markup, and a pattern that looks ahead from every `<` takes hours on a few megabytes of them.
 */
export function textBetweenTags(html: string, unseen: ReadonlySet<string> = UNSEEN_TAGS): string {
  const lower = asciiLower(html);
  const parts: string[] = [];
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) break;
    parts.push(html.slice(at, open));
    if (html.startsWith("<!--", open)) {
      // From inside the opener: a browser takes `<!-->` for a whole comment.
      const end = html.indexOf("-->", open + 2);
      parts.push(" ");
      at = end === -1 ? html.length : end + 3;
      continue;
    }
    const close = html.indexOf(">", open);
    if (close === -1) {
      at = open;
      break;
    }
    const [, slash, name = ""] = TAG_NAME.exec(lower.slice(open, open + TAG_NAME_MAX_CHARS)) ?? [];
    parts.push(BLOCK_TAGS.has(name) ? "\n" : " ");
    at = slash === "" && unseen.has(name) ? closingTagEnd(html, lower, name, close + 1) : close + 1;
  }
  parts.push(html.slice(at));
  return parts.join("");
}

function titleOf(html: string): string | undefined {
  const lower = asciiLower(html);
  const open = lower.indexOf("<title");
  const start = open === -1 ? -1 : html.indexOf(">", open);
  const end = start === -1 ? -1 : lower.indexOf("</title", start);
  if (end === -1) return undefined;
  return (
    decodeEntities(html.slice(start + 1, end))
      .replace(/\s+/g, " ")
      .trim() || undefined
  );
}

export function htmlText(html: string): {
  readonly title: string | undefined;
  readonly text: string;
} {
  return { title: titleOf(html), text: decodeEntities(textBetweenTags(html)) };
}

const tidy = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v\r\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

function charsetOf(contentType: string): string {
  return /charset=["']?([\w.:-]+)/i.exec(contentType)?.[1] ?? "utf-8";
}

function decode(body: Uint8Array, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType)).decode(body);
  } catch {
    // An unknown charset is read as UTF-8: a few wrong characters, not a failed call.
    return new TextDecoder("utf-8").decode(body);
  }
}

const isHtml = (mediaType: string): boolean =>
  mediaType === "text/html" || mediaType === "application/xhtml+xml";

const isPlainText = (mediaType: string): boolean =>
  mediaType.startsWith("text/") ||
  mediaType === "application/json" ||
  mediaType.endsWith("+json") ||
  mediaType === "application/xml" ||
  mediaType.endsWith("+xml");

export function pageText(
  body: Uint8Array,
  contentType: string,
  maxChars: number = PAGE_TEXT_MAX_CHARS,
): PageText {
  const mediaType = (contentType.split(";")[0] ?? "").trim().toLowerCase();
  // A page sent without a type is read as HTML when it looks like one.
  const raw =
    isHtml(mediaType) || isPlainText(mediaType) || mediaType === ""
      ? decode(body, contentType)
      : undefined;
  if (raw === undefined) return { title: undefined, text: "", isTextual: false, isCut: false };
  const isHtmlPage = isHtml(mediaType) || (mediaType === "" && /<html|<body|<p\b/i.test(raw));
  const { title, text } = isHtmlPage ? htmlText(raw) : { title: undefined, text: raw };
  const tidied = tidy(text);
  const isCut = tidied.length > maxChars;
  return { title, text: isCut ? tidied.slice(0, maxChars) : tidied, isTextual: true, isCut };
}

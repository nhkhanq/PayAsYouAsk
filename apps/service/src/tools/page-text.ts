// The readable text of a fetched page, for an agent: no markup, scripts, styles or comments, with
// line breaks kept where blocks end. A rough reading, not a browser's rendering.
export const PAGE_TEXT_MAX_CHARS = 20_000;

export type PageText = {
  readonly title: string | undefined;
  readonly text: string;
  readonly isTextual: boolean;
  /** The text was cut at `PAGE_TEXT_MAX_CHARS`. */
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

const BLOCK_END =
  /<\/?(?:p|div|br|li|ul|ol|h[1-6]|tr|table|section|article|header|footer|nav|main|aside|blockquote|pre|hr|dt|dd)\b[^>]*>/gi;

export function htmlText(html: string): {
  readonly title: string | undefined;
  readonly text: string;
} {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const title =
    titleMatch?.[1] === undefined
      ? undefined
      : decodeEntities(titleMatch[1]).replace(/\s+/g, " ").trim() || undefined;
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template|svg|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
      .replace(BLOCK_END, "\n")
      .replace(/<[^>]*>/g, " "),
  );
  return { title, text };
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

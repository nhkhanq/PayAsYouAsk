export type Language = "typescript" | "shell" | "json" | "http";

export type TokenKind =
  | "plain"
  | "comment"
  | "string"
  | "number"
  | "keyword"
  | "function"
  | "property"
  | "flag"
  | "variable";

export type Token = { readonly kind: TokenKind; readonly text: string };

type Rule = readonly [TokenKind, RegExp];

const STRING = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/y;

const RULES: Readonly<Record<Language, readonly Rule[]>> = {
  typescript: [
    ["comment", /\/\/[^\n]*/y],
    ["string", /`(?:\\.|[^`\\])*`/y],
    ["string", STRING],
    [
      "keyword",
      /\b(?:const|let|async|function|await|return|if|for|of|throw|new|export|import|from|typeof|true|false|null|undefined)\b/y,
    ],
    ["number", /\b(?:0x[0-9a-f]+|\d+(?:\.\d+)?)\b/iy],
    ["function", /\b[A-Za-z_$][\w$]*(?=\()/y],
  ],
  shell: [
    ["comment", /#[^\n]*/y],
    ["string", STRING],
    ["variable", /\$\{?\w+\}?/y],
    ["flag", /(?<=\s)--?[\w-]+/y],
    ["function", /(?<=^|\n|\|\s)[a-z][\w-]*/y],
  ],
  json: [
    ["property", /"(?:\\.|[^"\\\n])*"(?=\s*:)/y],
    ["string", STRING],
    ["keyword", /\b(?:true|false|null)\b/y],
    ["number", /-?\b\d+(?:\.\d+)?\b/y],
  ],
  http: [
    ["keyword", /^HTTP\/[\d.]+ \d+[^\n]*/my],
    ["property", /(?<=^|\n)[\w-]+(?=:)/y],
    ["string", STRING],
  ],
};

export function highlight(code: string, language: Language): Token[] {
  const rules = RULES[language];
  const tokens: Token[] = [];
  let plain = "";
  let index = 0;
  while (index < code.length) {
    let matched: Token | undefined;
    for (const [kind, pattern] of rules) {
      pattern.lastIndex = index;
      const match = pattern.exec(code);
      if (match !== null && match[0] !== "") {
        matched = { kind, text: match[0] };
        break;
      }
    }
    if (matched === undefined) {
      plain += code[index] ?? "";
      index += 1;
      continue;
    }
    if (plain !== "") tokens.push({ kind: "plain", text: plain });
    plain = "";
    tokens.push(matched);
    index += matched.text.length;
  }
  if (plain !== "") tokens.push({ kind: "plain", text: plain });
  return tokens;
}

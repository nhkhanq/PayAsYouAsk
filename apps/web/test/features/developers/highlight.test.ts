import { describe, expect, it } from "vitest";
import { highlight } from "#src/features/developers/highlight.ts";

const kinds = (code: string, language: Parameters<typeof highlight>[1]): string[] =>
  highlight(code, language)
    .filter((token) => token.kind !== "plain")
    .map((token) => `${token.kind}:${token.text}`);

describe("highlight", () => {
  it("gives back every character of the source, in order", () => {
    const source =
      'const token = /t="(.+)"/.exec(auth)?.[1];\nawait fetch(`${SERVICE}/v1`, { body });';
    expect(
      highlight(source, "typescript")
        .map((token) => token.text)
        .join(""),
    ).toBe(source);
  });

  it("marks keywords, strings, numbers and calls in TypeScript", () => {
    expect(kinds('const sent = await rpc("send_payment", 60);', "typescript")).toEqual([
      "keyword:const",
      "keyword:await",
      "function:rpc",
      'string:"send_payment"',
      "number:60",
    ]);
  });

  it("keeps a template literal whole", () => {
    expect(kinds("fetch(`${SERVICE}/v1/chat`)", "typescript")).toEqual([
      "function:fetch",
      "string:`${SERVICE}/v1/chat`",
    ]);
  });

  it("marks commands, flags, strings and variables in shell", () => {
    expect(kinds("curl -i -X POST $BASE/v1 -d '{}'", "shell")).toEqual([
      "function:curl",
      "flag:-i",
      "flag:-X",
      "variable:$BASE",
      "flag:-d",
      "string:'{}'",
    ]);
  });

  it("marks keys and values in JSON lines", () => {
    expect(kinds('{"done":true,"n":2}', "json")).toEqual([
      'property:"done"',
      "keyword:true",
      'property:"n"',
      "number:2",
    ]);
  });
});

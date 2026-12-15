import { describe, expect, it } from "vitest";
import { createTools } from "#src/tools/tools.ts";
import type { PageFetcher } from "#src/tools/safe-fetch.ts";
import {
  createOpenRouterWebSearcher,
  readWebSearchReply,
  WebSearchError,
  type WebSearcher,
} from "#src/tools/web-search.ts";

const REPLY = {
  choices: [
    {
      message: {
        content: "CKB rose 4% today. [coindesk.com](https://coindesk.com/a)",
        annotations: [
          {
            type: "url_citation",
            url_citation: {
              url: "https://coindesk.com/a",
              title: "CKB rises",
              content: "Nervos CKB rose 4%.",
              start_index: 0,
              end_index: 10,
            },
          },
          { type: "url_citation", url_citation: { url: "https://coindesk.com/a", title: "dup" } },
          { type: "url_citation", url_citation: { url: "javascript:alert(1)", title: "bad" } },
          { type: "other" },
        ],
      },
    },
  ],
};

describe("readWebSearchReply", () => {
  it("reads the answer and each cited page once, keeping only http and https links", () => {
    expect(readWebSearchReply(REPLY)).toEqual({
      answer: "CKB rose 4% today. [coindesk.com](https://coindesk.com/a)",
      sources: [
        { url: "https://coindesk.com/a", title: "CKB rises", snippet: "Nervos CKB rose 4%." },
      ],
    });
  });

  it("refuses a body that is not a chat completion", () => {
    expect(readWebSearchReply({ error: "x" })).toBeUndefined();
    expect(readWebSearchReply(null)).toBeUndefined();
  });
});

describe("createOpenRouterWebSearcher", () => {
  it("asks once with the web plugin on the Exa engine and five results", async () => {
    const sent: { url: string; body: Record<string, unknown>; auth: string }[] = [];
    const fakeFetch = ((url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      sent.push({
        url,
        body: JSON.parse(init.body as string) as Record<string, unknown>,
        auth: headers.authorization ?? "",
      });
      return Promise.resolve(new Response(JSON.stringify(REPLY), { status: 200 }));
    }) as typeof fetch;
    const searcher = createOpenRouterWebSearcher({
      baseUrl: "https://router.test/api/v1",
      providerApiKey: "test-key",
      providerModelId: "anthropic/claude-haiku-5.5",
      fetch: fakeFetch,
      nowMs: () => Date.UTC(2026, 11, 14),
    });

    const found = await searcher.search("What moved CKB today?", new AbortController().signal);

    expect(found.sources).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe("https://router.test/api/v1/chat/completions");
    expect(sent[0]?.auth).toBe("Bearer test-key");
    expect(sent[0]?.body.plugins).toEqual([{ id: "web", engine: "exa", max_results: 5 }]);
    expect(JSON.stringify(sent[0]?.body.messages)).toContain("Today is 2026-12-14");
  });

  it("throws on a refusal or an empty reply, so the paid call is served again", async () => {
    const answering = (status: number, body: unknown) =>
      createOpenRouterWebSearcher({
        baseUrl: "https://router.test",
        providerApiKey: "k",
        providerModelId: "m",
        fetch: () => Promise.resolve(new Response(JSON.stringify(body), { status })),
      });
    const signal = new AbortController().signal;
    await expect(answering(402, {}).search("q", signal)).rejects.toBeInstanceOf(WebSearchError);
    await expect(
      answering(200, { choices: [{ message: { content: "" } }] }).search("q", signal),
    ).rejects.toBeInstanceOf(WebSearchError);
  });
});

describe("web-search tool", () => {
  const pages = {} as PageFetcher;
  const searcher: WebSearcher = {
    model: "m",
    search: (query) => Promise.resolve({ answer: `about ${query}`, sources: [] }),
  };
  const tool = createTools({
    pages,
    rate: () => undefined,
    isRateSimulated: false,
    webSearcher: searcher,
  }).find((entry) => entry.name === "web-search");

  it("is offered only with a searcher", () => {
    expect(tool).toBeDefined();
    const without = createTools({ pages, rate: () => undefined, isRateSimulated: false });
    expect(without.some((entry) => entry.name === "web-search")).toBe(false);
  });

  it("refuses a missing, empty, long or extra input before any charge", async () => {
    for (const input of [
      {},
      { query: " " },
      { query: "x".repeat(501) },
      { query: "a", url: "b" },
    ]) {
      expect(await tool?.prepare(input, "quote")).toMatchObject({ refuse: "INPUT_INVALID" });
    }
  });

  it("answers the trimmed query once paid", async () => {
    const prepared = await tool?.prepare({ query: "  ckb news " }, "paid");
    if (prepared === undefined || !("ok" in prepared)) throw new Error("not prepared");
    expect(await prepared.ok.run(new AbortController().signal)).toEqual({
      query: "ckb news",
      model: "m",
      answer: "about ckb news",
      sources: [],
    });
  });
});

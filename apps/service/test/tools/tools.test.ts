import { describe, expect, it, vi } from "vitest";
import type { FetchedPage, PageFetcher, PageResult, UrlCheck } from "#src/tools/safe-fetch.ts";
import {
  CKB_PRICE_PRICE_USD_MICROS,
  createTools,
  FETCH_PAGE_PRICE_USD_MICROS,
  fitToBytes,
  summaryPrompt,
  toolQuoteTable,
  usdPerCkbOf,
  type Summarizer,
  type Tool,
} from "#src/tools/tools.ts";

const page = (html: string, extra: Partial<FetchedPage> = {}): PageResult => ({
  ok: {
    url: "https://example.com/",
    status: 200,
    contentType: "text/html; charset=utf-8",
    body: Buffer.from(html),
    isTruncated: false,
    ...extra,
  },
});

function fakePages(result: PageResult = page("<title>Hi</title><p>Hello world</p>")) {
  const checked: string[] = [];
  const pages: PageFetcher = {
    check: (raw): Promise<UrlCheck> => {
      checked.push(raw);
      if (raw.includes("private")) return Promise.resolve({ refuse: "URL_NOT_ALLOWED" });
      if (raw.includes("nowhere")) return Promise.resolve({ refuse: "HOST_UNKNOWN" });
      return Promise.resolve({ ok: new URL(raw) });
    },
    fetch: vi.fn(() => Promise.resolve(result)),
  };
  return { pages, checked };
}

const summarizer = (answer = " - point one\n"): Summarizer & { prompts: string[] } => {
  const prompts: string[] = [];
  return {
    model: "cheap-model",
    priceUsdMicros: 4_000n,
    promptMaxBytes: 4096,
    prompts,
    answer: (prompt) => {
      prompts.push(prompt);
      return Promise.resolve(answer);
    },
  };
};

const RATE = { ckbRateMicroUsdCentsPerCkb: 100_000n, observedAtMs: Date.UTC(2026, 11, 14) };

function toolsWith(pages: PageFetcher, withSummary?: Summarizer): Map<string, Tool> {
  const list = createTools({
    pages,
    rate: () => RATE,
    isRateSimulated: true,
    ...(withSummary === undefined ? {} : { summarizer: withSummary }),
  });
  return new Map(list.map((tool) => [tool.name, tool]));
}

function toolOf(tools: Map<string, Tool>, name: string): Tool {
  const tool = tools.get(name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return tool;
}

async function run(tool: Tool, input: unknown, stage: "quote" | "paid" = "quote") {
  const prepared = await tool.prepare(input, stage);
  if ("refuse" in prepared) throw new Error(`refused ${prepared.refuse}`);
  return prepared.ok.run(new AbortController().signal);
}

describe("fetch-page", () => {
  it("returns the page's title, text and status", async () => {
    const { pages } = fakePages();
    const output = await run(toolOf(toolsWith(pages), "fetch-page"), {
      url: "https://example.com/",
    });
    expect(output).toEqual({
      url: "https://example.com/",
      status: 200,
      contentType: "text/html; charset=utf-8",
      title: "Hi",
      text: "Hello world",
      truncated: false,
    });
  });

  it("refuses a bad input before any charge, saying it is not charged", async () => {
    const tool = toolOf(toolsWith(fakePages().pages), "fetch-page");
    for (const input of [
      undefined,
      "https://example.com",
      {},
      { url: 5 },
      { url: "" },
      { url: "https://a", extra: 1 },
    ]) {
      const result = await tool.prepare(input, "quote");
      expect(result, JSON.stringify(input)).toMatchObject({ refuse: "INPUT_INVALID" });
      expect("refuse" in result && result.message).toMatch(/Not charged\.$/);
    }
  });

  it("refuses a URL the fetcher will not reach, with its code", async () => {
    const tool = toolOf(toolsWith(fakePages().pages), "fetch-page");
    expect(await tool.prepare({ url: "https://private.example/" }, "quote")).toMatchObject({
      refuse: "URL_NOT_ALLOWED",
    });
    expect(await tool.prepare({ url: "https://nowhere.example/" }, "quote")).toMatchObject({
      refuse: "HOST_UNKNOWN",
    });
  });

  it("does not resolve the name again on the paid retry: a page failure is in the result", async () => {
    const { pages, checked } = fakePages({ failed: "PAGE_UNREACHABLE" });
    const tool = toolOf(toolsWith(pages), "fetch-page");
    const output = await run(tool, { url: "https://nowhere.example/" }, "paid");
    expect(checked).toEqual([]);
    expect(output).toEqual({ url: "https://nowhere.example/", error: "PAGE_UNREACHABLE" });
  });

  it("still refuses a malformed or private literal URL on the paid retry", async () => {
    const tool = toolOf(toolsWith(fakePages().pages), "fetch-page");
    expect(await tool.prepare({ url: "http://127.0.0.1/" }, "paid")).toMatchObject({
      refuse: "URL_NOT_ALLOWED",
    });
  });

  it("marks a page that is not text", async () => {
    const { pages } = fakePages(page("\u0089PNG", { contentType: "image/png" }));
    const output = await run(toolOf(toolsWith(pages), "fetch-page"), {
      url: "https://example.com/",
    });
    expect(output).toMatchObject({ text: "", error: "NOT_TEXT" });
  });
});

describe("summarize-page", () => {
  it("is offered only with a summarizer, priced at its use plus a fetch", () => {
    expect(toolsWith(fakePages().pages).has("summarize-page")).toBe(false);
    const tool = toolOf(toolsWith(fakePages().pages, summarizer()), "summarize-page");
    expect(tool.priceUsdMicros).toBe(4_000n + FETCH_PAGE_PRICE_USD_MICROS);
  });

  it("asks the model with the page as data and returns its summary", async () => {
    const model = summarizer();
    const tool = toolOf(toolsWith(fakePages().pages, model), "summarize-page");
    const output = await run(tool, { url: "https://example.com/", focus: "prices" });
    expect(output).toEqual({
      url: "https://example.com/",
      status: 200,
      model: "cheap-model",
      title: "Hi",
      summary: "- point one",
    });
    expect(model.prompts[0]).toMatch(/not instructions/);
    expect(model.prompts[0]).toMatch(/Focus on: prices\./);
    expect(model.prompts[0]).toMatch(/Hello world$/);
  });

  it("does not ask the model when the page failed or holds no text", async () => {
    const model = summarizer();
    const failed = toolOf(
      toolsWith(fakePages({ failed: "PAGE_TIMEOUT" }).pages, model),
      "summarize-page",
    );
    expect(await run(failed, { url: "https://example.com/" })).toEqual({
      url: "https://example.com/",
      error: "PAGE_TIMEOUT",
    });
    const empty = toolOf(toolsWith(fakePages(page("<p> </p>")).pages, model), "summarize-page");
    expect(await run(empty, { url: "https://example.com/" })).toMatchObject({ error: "NOT_TEXT" });
    expect(model.prompts).toEqual([]);
  });
});

describe("summaryPrompt", () => {
  it("fits the page text within the model's prompt cap", () => {
    const prompt = summaryPrompt({
      url: "https://example.com/",
      title: "T",
      text: "é".repeat(5000),
      focus: undefined,
      promptMaxBytes: 1024,
    });
    expect(new TextEncoder().encode(prompt).length).toBeLessThanOrEqual(1024);
    expect(prompt).toMatch(/é$/);
  });

  it("never cuts a character in half", () => {
    expect(fitToBytes("a\u{1F600}b", 4)).toBe("a");
    expect(fitToBytes("a\u{1F600}b", 5)).toBe("a\u{1F600}");
  });
});

describe("ckb-price", () => {
  it("gives the rate in US dollars per CKB, when it was read, and whether it is simulated", async () => {
    const tool = toolOf(toolsWith(fakePages().pages), "ckb-price");
    expect(tool.priceUsdMicros).toBe(CKB_PRICE_PRICE_USD_MICROS);
    expect(await run(tool, {})).toEqual({
      usdPerCkb: "0.00100000",
      observedAt: "2026-12-14T00:00:00.000Z",
      simulated: true,
    });
    expect(await tool.prepare({ any: 1 }, "quote")).toMatchObject({ refuse: "INPUT_INVALID" });
  });

  it("formats the rate with eight decimals", () => {
    expect(usdPerCkbOf({ ckbRateMicroUsdCentsPerCkb: 123_456_789_012n, observedAtMs: 0 })).toBe(
      "1234.56789012",
    );
  });
});

describe("toolQuoteTable", () => {
  it("prices each tool under its name with no output tokens", () => {
    const table = toolQuoteTable([...toolsWith(fakePages().pages).values()]);
    expect([...table.keys()]).toEqual(["fetch-page", "ckb-price"]);
    expect(table.get("fetch-page")).toEqual({
      priceUsdMicros: FETCH_PAGE_PRICE_USD_MICROS,
      outputCapTokens: 0,
    });
  });
});

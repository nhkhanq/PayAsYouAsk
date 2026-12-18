import { describe, expect, it } from "vitest";
import { research, type ResearchStep } from "#src/features/tools/auto-research.ts";
import type { ToolName, ToolOutput, ToolQuote } from "#src/features/tools/tool-client.ts";
import type { ToolRunner, ToolRunState } from "#src/features/tools/tool-run.ts";

const quoteOf = (name: ToolName): ToolQuote => ({
  name,
  priceUsdMicros: 15_000n,
  priceShannons: 1n,
  feeShannons: 0n,
  validUntilMs: Number.MAX_SAFE_INTEGER,
});
const QUOTES = [quoteOf("web-search"), quoteOf("summarize-page")];

const SEARCH_OUTPUT: ToolOutput = {
  query: "fiber network fees",
  answer: "Fiber charges a small routing fee.",
  sources: [{ title: "Fiber docs", url: "https://docs.fiber.world/fees", snippet: "Fees" }],
};

type Call = { readonly name: ToolName; readonly input: Readonly<Record<string, string>> };

/** A runner that settles each use as told, recording what it ran and every reset. */
function fakeRunner(outcomes: Partial<Record<ToolName, ToolRunState>>) {
  const calls: Call[] = [];
  let resets = 0;
  let state: ToolRunState = { status: "idle" };
  const runner: ToolRunner = {
    getState: () => state,
    subscribe: () => () => undefined,
    run: (quote, input) => {
      calls.push({ name: quote.name, input });
      state = outcomes[quote.name] ?? { status: "done", tool: quote.name, output: {} };
      return Promise.resolve();
    },
    checkAgain: () => Promise.resolve(),
    reset: () => {
      resets += 1;
      state = { status: "idle" };
      return true;
    },
  };
  return { runner, calls, resetCount: () => resets };
}

const done = (tool: ToolName, output: ToolOutput): ToolRunState => ({
  status: "done",
  tool,
  output,
});

describe("researching a question before it is sent", () => {
  it("searches the question, reads the top result, and gives both as files", async () => {
    const { runner, calls, resetCount } = fakeRunner({
      "web-search": done("web-search", SEARCH_OUTPUT),
      "summarize-page": done("summarize-page", {
        url: "https://docs.fiber.world/fees",
        title: "Fees",
        summary: "A short summary.",
      }),
    });
    const steps: ResearchStep[] = [];
    const result = await research({
      runner,
      text: "What are Fiber network fees?",
      skills: new Set(["web-search", "summarize-page"]),
      quotes: QUOTES,
      onStep: (step) => {
        steps.push(step);
      },
    });
    expect(calls).toEqual([
      { name: "web-search", input: { query: "What are Fiber network fees?" } },
      { name: "summarize-page", input: { url: "https://docs.fiber.world/fees" } },
    ]);
    expect(steps).toEqual(["search", "read"]);
    expect(resetCount()).toBe(2);
    if (!("files" in result)) throw new Error("research stopped");
    expect(result.files.map((file) => file.name)).toEqual([
      "web-search.md",
      "docs.fiber.world-summary.md",
    ]);
    expect(result.files[0]?.content).toContain("Fiber charges a small routing fee.");
  });

  it("reads the link in the question rather than a search result", async () => {
    const { runner, calls } = fakeRunner({ "web-search": done("web-search", SEARCH_OUTPUT) });
    await research({
      runner,
      text: "Summarize https://example.org/post please",
      skills: new Set(["web-search", "summarize-page"]),
      quotes: QUOTES,
      onStep: () => undefined,
    });
    expect(calls).toEqual([
      { name: "web-search", input: { query: "Summarize please" } },
      { name: "summarize-page", input: { url: "https://example.org/post" } },
    ]);
  });

  it("pays for nothing when the only skill reads pages and the question has no link", async () => {
    const { runner, calls } = fakeRunner({});
    const result = await research({
      runner,
      text: "Hello there",
      skills: new Set(["summarize-page"]),
      quotes: QUOTES,
      onStep: () => undefined,
    });
    expect(calls).toEqual([]);
    expect(result).toEqual({ files: [] });
  });

  it("skips a skill the service does not sell now", async () => {
    const { runner, calls } = fakeRunner({});
    await research({
      runner,
      text: "What is CKB?",
      skills: new Set(["web-search"]),
      quotes: [],
      onStep: () => undefined,
    });
    expect(calls).toEqual([]);
  });

  it.each([["unknown"], ["run-again"], ["limit-reached"], ["no-funds"], ["not-paid"]] as const)(
    "stops at a use that ends %s and leaves it with the runner to show",
    async (status) => {
      const { runner, calls, resetCount } = fakeRunner({
        "web-search": { status, tool: "web-search" },
      });
      const result = await research({
        runner,
        text: "What is CKB?",
        skills: new Set(["web-search", "summarize-page"]),
        quotes: QUOTES,
        onStep: () => undefined,
      });
      expect(result).toEqual({ stopped: status });
      expect(calls).toHaveLength(1);
      expect(resetCount()).toBe(0);
    },
  );
});

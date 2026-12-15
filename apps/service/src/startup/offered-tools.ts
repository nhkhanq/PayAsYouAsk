import type { RateReading } from "@payasyouask/core";
import type { ChatGateway } from "#src/chat/chat-gateway.ts";
import { promptMaxBytesOf } from "#src/chat/chat-models.ts";
import type { ServiceConfig } from "#src/config.ts";
import type { ToolsOptions } from "#src/http/routes/tool-routes.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import type { createQuoteBook } from "#src/pricing/quote-book.ts";
import type { QuoteTable } from "#src/pricing/quote.ts";
import { createPageFetcher } from "#src/tools/safe-fetch.ts";
import { createTools, type Summarizer, toolQuoteTable } from "#src/tools/tools.ts";
import type { WebSearcher } from "#src/tools/web-search.ts";
import { createUsageLedger } from "#src/usage/usage-ledger.ts";

// The free-try model writes summaries: the cheapest the service offers. A summary is priced at one
// use of it, so its cap on prompt bytes bounds how much of a page it reads.
export function summarizerFrom(
  gateway: ChatGateway,
  prices: QuoteTable,
  model: string,
): Summarizer | undefined {
  const entry = prices.get(model);
  if (entry === undefined) return undefined;
  return {
    model,
    priceUsdMicros: entry.priceUsdMicros,
    promptMaxBytes: promptMaxBytesOf(model),
    answer: async (prompt, signal) => {
      let text = "";
      await gateway.answer(
        { model, prompt, outputCapTokens: entry.outputCapTokens },
        {
          begin: () => undefined,
          write: (delta) => {
            text += delta;
          },
        },
        signal,
      );
      return text;
    },
  };
}

// The cheapest curated model with tool use; Exa does the searching, it only writes the answer.
export const WEB_SEARCH_MODEL_ID = "anthropic/claude-haiku-5.5";

// Tools have a gate and caps of their own, so an agent's many small calls never use up the caps
// that bound chat and image spending. Their counts are kept in memory only.
export function toolsFor(options: {
  readonly config: ServiceConfig;
  readonly gateOptions: Omit<Parameters<typeof createF402Gate>[0], "quotes" | "budget">;
  readonly bookFor: (prices: QuoteTable) => ReturnType<typeof createQuoteBook>;
  readonly rate: () => RateReading | undefined;
  readonly isRateSimulated: boolean;
  readonly summarizer: Summarizer | undefined;
  readonly webSearcher: WebSearcher | undefined;
  readonly pausedUntil: (nowMs: number) => number | undefined;
}): ToolsOptions | undefined {
  const { config, summarizer, webSearcher } = options;
  if (config.toolDailyCap === 0) return undefined;
  const list = createTools({
    pages: createPageFetcher(),
    rate: options.rate,
    isRateSimulated: options.isRateSimulated,
    ...(summarizer === undefined ? {} : { summarizer }),
    ...(webSearcher === undefined ? {} : { webSearcher }),
  });
  const book = options.bookFor(toolQuoteTable(list));
  const budget = createUsageLedger({
    limits: {
      ...config.usageLimits,
      modelDailyCaps: new Map(),
      defaultModelDailyCap: config.toolDailyCap,
      globalDailyCap: config.toolDailyCap * list.length,
    },
    pausedUntil: options.pausedUntil,
  });
  return { gate: createF402Gate({ ...options.gateOptions, quotes: book, budget }), book, list };
}

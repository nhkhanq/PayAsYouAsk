import { buildRateQuote, type RateReading } from "@payasyouask/core";
import type { Quote, QuoteResult, QuoteTable } from "#src/quote.ts";

export class QuoteBookError extends RangeError {
  override readonly name = "QuoteBookError";
  readonly code: "PRICE_NOT_POSITIVE" | "FEE_RATE_INVALID";

  constructor(code: "PRICE_NOT_POSITIVE" | "FEE_RATE_INVALID", message: string) {
    super(message);
    this.code = code;
  }
}

export type QuoteBook = {
  /** Synchronous: priced from the last reading, which core refuses once it is stale. */
  readonly quote: (model: string) => QuoteResult;
  readonly has: (model: string) => boolean;
  readonly list: () =>
    { readonly ok: readonly Quote[] } | { readonly refuse: "RATE_STALE" | "RATE_MISSING" };
  /** True while prices or the rate are placeholders, so every answer can say so. */
  readonly isSimulated: boolean;
};

export function createQuoteBook(options: {
  readonly prices: QuoteTable;
  readonly rate: () => RateReading | undefined;
  readonly feeRatePpm: bigint;
  readonly now: () => number;
  readonly maxRateAgeMs: number;
  readonly validitySec: number;
  readonly isSimulated: boolean;
}): QuoteBook {
  const { prices, rate, feeRatePpm, now, maxRateAgeMs, validitySec, isSimulated } = options;
  if (feeRatePpm < 0n || feeRatePpm > 1_000_000n) {
    throw new QuoteBookError("FEE_RATE_INVALID", "fee rate must be from 0 to 1000000 ppm");
  }
  for (const [model, { priceUsdCents }] of prices) {
    if (priceUsdCents <= 0n) {
      throw new QuoteBookError("PRICE_NOT_POSITIVE", `price of ${model} must be above zero`);
    }
  }

  function quote(model: string): QuoteResult {
    const entry = prices.get(model);
    if (entry === undefined) return { refuse: "MODEL_UNKNOWN" };
    const built = buildRateQuote({
      priceUsdCents: entry.priceUsdCents,
      reading: rate(),
      feeRatePpm,
      nowMs: now(),
      maxRateAgeMs,
      validitySec,
    });
    if ("ok" in built)
      return { ok: { ...built.ok, model, outputCapTokens: entry.outputCapTokens } };
    // A rate that is not positive cannot be used, which is the same as having none.
    if (built.refuse === "RATE_STALE") return { refuse: "RATE_STALE" };
    if (built.refuse === "RATE_MISSING" || built.refuse === "RATE_NOT_POSITIVE") {
      return { refuse: "RATE_MISSING" };
    }
    // Prices and the fee rate are checked when the book is built, so another code is a bug, not a client error.
    throw new RangeError(`quote for ${model} refused: ${built.refuse}`);
  }

  return {
    quote,
    has: (model) => prices.has(model),
    list() {
      const quotes: Quote[] = [];
      for (const model of prices.keys()) {
        const result = quote(model);
        if ("refuse" in result) {
          // The models come from the table, so MODEL_UNKNOWN cannot happen here.
          return { refuse: result.refuse === "RATE_STALE" ? "RATE_STALE" : "RATE_MISSING" };
        }
        quotes.push(result.ok);
      }
      return { ok: quotes };
    },
    isSimulated,
  };
}

import {
  buildRateQuote,
  USD_MICROS_PER_CENT,
  type RateQuote,
  type RateReading,
} from "@payasyouask/core";
import type { Quote, QuoteResult, QuoteTable } from "#src/pricing/quote.ts";

export class QuoteBookError extends RangeError {
  override readonly name = "QuoteBookError";
  readonly code: "PRICE_NOT_POSITIVE" | "FEE_RATE_INVALID";

  constructor(code: "PRICE_NOT_POSITIVE" | "FEE_RATE_INVALID", message: string) {
    super(message);
    this.code = code;
  }
}

export type UsdCentsQuote =
  { readonly ok: RateQuote } | { readonly refuse: "RATE_STALE" | "RATE_MISSING" };

// The app refreshes a shown quote when it expires, at most a few seconds late.
const SHOWN_QUOTE_GRACE_MS = 15_000;

export type QuoteBook = {
  /**
   * What a use is charged: the cheapest of the current reading and any reading that a quote still
   * valid may show, so a rise in the rate never refuses a price the user was shown.
   */
  readonly quote: (model: string) => QuoteResult;
  /** A top-up from the service's direct peer: no routing fee. */
  readonly quoteUsdCents: (priceUsdCents: bigint) => UsdCentsQuote;
  readonly has: (model: string) => boolean;
  /** What is shown: priced from the current reading only. */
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
  for (const [model, { priceUsdMicros }] of prices) {
    if (priceUsdMicros <= 0n) {
      throw new QuoteBookError("PRICE_NOT_POSITIVE", `price of ${model} must be above zero`);
    }
  }

  const honoredMs = validitySec * 1000 + SHOWN_QUOTE_GRACE_MS;
  let lastSeen: RateReading | undefined;
  let superseded: { readonly reading: RateReading; readonly untilMs: number }[] = [];

  function currentReading(nowMs: number): RateReading | undefined {
    const reading = rate();
    const isSame =
      reading?.ckbRateMicroUsdCentsPerCkb === lastSeen?.ckbRateMicroUsdCentsPerCkb &&
      reading?.observedAtMs === lastSeen?.observedAtMs;
    if (!isSame) {
      // Every shown quote is priced here, so a reading never seen was never shown.
      if (lastSeen !== undefined)
        superseded.push({ reading: lastSeen, untilMs: nowMs + honoredMs });
      lastSeen = reading;
    }
    superseded = superseded.filter((entry) => nowMs < entry.untilMs);
    return reading;
  }

  function priced(
    priceUsdMicros: bigint,
    rateFeePpm: bigint,
    subject: string,
    isCharge: boolean,
  ): UsdCentsQuote {
    const nowMs = now();
    const build = (reading: RateReading | undefined) =>
      buildRateQuote({
        priceUsdMicros,
        reading,
        feeRatePpm: rateFeePpm,
        nowMs,
        maxRateAgeMs,
        validitySec,
      });
    const built = build(currentReading(nowMs));
    if ("ok" in built) {
      if (!isCharge) return built;
      let cheapest = built.ok;
      for (const { reading } of superseded) {
        const earlier = build(reading);
        if ("ok" in earlier && earlier.ok.totalShannons < cheapest.totalShannons) {
          cheapest = earlier.ok;
        }
      }
      return { ok: cheapest };
    }
    // A rate that is not positive cannot be used, which is the same as having none.
    if (built.refuse === "RATE_STALE") return { refuse: "RATE_STALE" };
    if (built.refuse === "RATE_MISSING" || built.refuse === "RATE_NOT_POSITIVE") {
      return { refuse: "RATE_MISSING" };
    }
    // Prices and the fee rate are checked before, so another code is a bug, not a client error.
    throw new RangeError(`quote for ${subject} refused: ${built.refuse}`);
  }

  function quote(model: string, isCharge = true): QuoteResult {
    const entry = prices.get(model);
    if (entry === undefined) return { refuse: "MODEL_UNKNOWN" };
    const built = priced(entry.priceUsdMicros, feeRatePpm, model, isCharge);
    if ("refuse" in built) return built;
    const { outputCapTokens, videoSeconds } = entry;
    return {
      ok: {
        ...built.ok,
        model,
        outputCapTokens,
        ...(videoSeconds === undefined ? {} : { videoSeconds }),
      },
    };
  }

  return {
    quote: (model) => quote(model),
    quoteUsdCents(priceUsdCents) {
      if (priceUsdCents <= 0n) {
        throw new QuoteBookError("PRICE_NOT_POSITIVE", "a top-up must be above zero");
      }
      return priced(priceUsdCents * USD_MICROS_PER_CENT, 0n, "a top-up", true);
    },
    has: (model) => prices.has(model),
    list() {
      const quotes: Quote[] = [];
      for (const model of prices.keys()) {
        const result = quote(model, false);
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

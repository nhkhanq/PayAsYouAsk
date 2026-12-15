import { describe, expect, it } from "vitest";
import { convertUsdCentsToShannons } from "#src/price-conversion.ts";
import {
  buildRateQuote,
  checkInvoiceWithinQuote,
  checkQuoteValid,
  checkRateFresh,
  RATE_QUOTE_REFUSAL_CODES,
  type RateQuote,
  type RateReading,
} from "#src/rate-quote.ts";

const NOW_MS = 1_800_000_000_000;
const MAX_AGE_MS = 120_000;
const RATE = 700_000n;
const reading = (ageMs: number, rate = RATE): RateReading => ({
  ckbRateMicroUsdCentsPerCkb: rate,
  observedAtMs: NOW_MS - ageMs,
});
const build = (overrides: Partial<Parameters<typeof buildRateQuote>[0]> = {}) =>
  buildRateQuote({
    priceUsdMicros: 20_000n,
    reading: reading(0),
    feeRatePpm: 100_000n,
    nowMs: NOW_MS,
    maxRateAgeMs: MAX_AGE_MS,
    validitySec: 60,
    ...overrides,
  });
const quoteOf = (overrides: Partial<Parameters<typeof buildRateQuote>[0]> = {}): RateQuote => {
  const built = build(overrides);
  if ("refuse" in built) throw new Error(`unexpected refusal ${built.refuse}`);
  return built.ok;
};

describe("checkRateFresh", () => {
  it("accepts a reading younger than the limit", () => {
    expect(
      checkRateFresh({ reading: reading(119_999), nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS }),
    ).toEqual({
      ok: reading(119_999),
    });
  });

  it("refuses a reading exactly at the limit with RATE_STALE", () => {
    expect(
      checkRateFresh({ reading: reading(MAX_AGE_MS), nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS }),
    ).toEqual({
      refuse: "RATE_STALE",
    });
  });

  it("refuses an older reading with RATE_STALE", () => {
    expect(
      checkRateFresh({ reading: reading(500_000), nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS }),
    ).toEqual({
      refuse: "RATE_STALE",
    });
  });

  it("refuses a reading from the future with RATE_STALE", () => {
    expect(checkRateFresh({ reading: reading(-1), nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS })).toEqual({
      refuse: "RATE_STALE",
    });
  });

  it("refuses no reading with RATE_MISSING", () => {
    expect(checkRateFresh({ reading: undefined, nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS })).toEqual({
      refuse: "RATE_MISSING",
    });
  });

  it("refuses a zero or negative rate with RATE_NOT_POSITIVE", () => {
    for (const rate of [0n, -1n]) {
      expect(
        checkRateFresh({ reading: reading(0, rate), nowMs: NOW_MS, maxAgeMs: MAX_AGE_MS }),
      ).toEqual({
        refuse: "RATE_NOT_POSITIVE",
      });
    }
  });

  it("throws RangeError on a limit or clock that is not a positive integer", () => {
    for (const maxAgeMs of [0, -1, 1.5, Number.NaN]) {
      expect(() => checkRateFresh({ reading: reading(0), nowMs: NOW_MS, maxAgeMs })).toThrow(
        RangeError,
      );
    }
    for (const nowMs of [-1, 1.5, Number.NaN]) {
      expect(() => checkRateFresh({ reading: reading(0), nowMs, maxAgeMs: MAX_AGE_MS })).toThrow(
        RangeError,
      );
    }
  });
});

describe("buildRateQuote", () => {
  it("prices 2 US cents at 0.7 US cent per CKB with the fee on top and a validity window", () => {
    const quote = quoteOf();
    const expectedPrice = (2n * 1_000_000n * 100_000_000n + RATE - 1n) / RATE;
    expect(quote.priceShannons).toBe(expectedPrice);
    expect(quote.feeShannons).toBe((expectedPrice * 100_000n + 999_999n) / 1_000_000n);
    expect(quote.totalShannons).toBe(quote.priceShannons + quote.feeShannons);
    expect(quote.issuedAtMs).toBe(NOW_MS);
    expect(quote.validUntilMs).toBe(NOW_MS + 60_000);
    expect(quote.rateObservedAtMs).toBe(NOW_MS);
  });

  it("changes the quote when the rate changes", () => {
    const low = quoteOf({ reading: reading(0, 700_000n) });
    const high = quoteOf({ reading: reading(0, 1_400_000n) });
    expect(high.priceShannons).toBe((low.priceShannons + 1n) / 2n);
    expect(high.priceShannons).toBeLessThan(low.priceShannons);
  });

  it("refuses a stale rate with RATE_STALE", () => {
    expect(build({ reading: reading(MAX_AGE_MS) })).toEqual({ refuse: "RATE_STALE" });
  });

  it("refuses a missing rate with RATE_MISSING and a bad rate with RATE_NOT_POSITIVE", () => {
    expect(build({ reading: undefined })).toEqual({ refuse: "RATE_MISSING" });
    expect(build({ reading: reading(0, 0n) })).toEqual({ refuse: "RATE_NOT_POSITIVE" });
  });

  it("keeps the code of a price or fee refusal", () => {
    expect(build({ priceUsdMicros: -1n })).toEqual({ refuse: "PRICE_NEGATIVE" });
    expect(build({ feeRatePpm: 1_000_001n })).toEqual({ refuse: "FEE_RATE_INVALID" });
  });

  it("throws RangeError on a validity that is not a positive integer of seconds", () => {
    for (const validitySec of [0, -1, 0.5]) {
      expect(() => build({ validitySec })).toThrow(RangeError);
    }
  });

  it("agrees with the plain conversion of the same price and rate", () => {
    expect(
      convertUsdCentsToShannons({ priceUsdCents: 2n, ckbRateMicroUsdCentsPerCkb: RATE }),
    ).toEqual({
      ok: quoteOf().priceShannons,
    });
  });
});

describe("checkQuoteValid", () => {
  it("accepts a quote before its end and refuses it at its end with QUOTE_EXPIRED", () => {
    const quote = quoteOf();
    expect(checkQuoteValid({ quote, nowMs: quote.validUntilMs - 1 })).toEqual({ ok: quote });
    expect(checkQuoteValid({ quote, nowMs: quote.validUntilMs })).toEqual({
      refuse: "QUOTE_EXPIRED",
    });
    expect(checkQuoteValid({ quote, nowMs: quote.validUntilMs + 1 })).toEqual({
      refuse: "QUOTE_EXPIRED",
    });
  });
});

describe("checkInvoiceWithinQuote", () => {
  it("accepts an invoice for exactly the quoted price", () => {
    const quote = quoteOf();
    expect(checkInvoiceWithinQuote({ invoiceAmountShannons: quote.priceShannons, quote })).toEqual({
      ok: quote.priceShannons,
    });
  });

  it("refuses an invoice one shannon above the quote with INVOICE_ABOVE_QUOTE", () => {
    const quote = quoteOf();
    expect(
      checkInvoiceWithinQuote({ invoiceAmountShannons: quote.priceShannons + 1n, quote }),
    ).toEqual({
      refuse: "INVOICE_ABOVE_QUOTE",
    });
  });

  it("refuses an invoice whose amount the payer chooses with INVOICE_ABOVE_QUOTE", () => {
    expect(checkInvoiceWithinQuote({ invoiceAmountShannons: undefined, quote: quoteOf() })).toEqual(
      {
        refuse: "INVOICE_ABOVE_QUOTE",
      },
    );
  });
});

describe("RATE_QUOTE_REFUSAL_CODES", () => {
  it("lists the codes this module adds", () => {
    expect(RATE_QUOTE_REFUSAL_CODES).toEqual([
      "RATE_STALE",
      "QUOTE_EXPIRED",
      "INVOICE_ABOVE_QUOTE",
    ]);
  });
});

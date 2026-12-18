import { describe, expect, it } from "vitest";
import { convertUsdMicrosToShannons } from "#src/price-conversion.ts";
import { buildRateQuote, checkInvoiceWithinQuote } from "#src/rate-quote.ts";

const CASES = 2000;
const SEED = 0x2f6e2b1n;
const NOW_MS = 1_800_000_000_000;
const UNITS_PER_USD_MICRO_PER_CKB = 100n * 100_000_000n;
const MASK_64 = (1n << 64n) - 1n;

// xorshift64 over bigint: deterministic, no library, no Math.random.
function createRandom(seed: bigint): (bound: bigint) => bigint {
  let state = seed || 1n;
  return (bound) => {
    state ^= (state << 13n) & MASK_64;
    state ^= state >> 7n;
    state ^= (state << 17n) & MASK_64;
    return state % bound;
  };
}

function quoteFor(priceUsdMicros: bigint, rate: bigint, feeRatePpm: bigint) {
  const built = buildRateQuote({
    priceUsdMicros,
    reading: { ckbRateMicroUsdCentsPerCkb: rate, observedAtMs: NOW_MS },
    feeRatePpm,
    nowMs: NOW_MS,
    maxRateAgeMs: 120_000,
    validitySec: 60,
  });
  if ("refuse" in built) throw new Error(`refused ${built.refuse}`);
  return built.ok;
}

describe("a quote over random prices, rates and fees", () => {
  it(`never lets an invoice exceed its quote (${String(CASES)} cases, seed ${String(SEED)})`, () => {
    const next = createRandom(SEED);
    for (let index = 0; index < CASES; index++) {
      const priceUsdMicros = next(100_000_001n);
      const rate = next(1_000_000_000_000n) + 1n;
      const feeRatePpm = next(1_000_001n);
      const context = `seed ${String(SEED)} case ${String(index)}: ${String(priceUsdMicros)} ${String(rate)} ${String(feeRatePpm)}`;
      const quote = quoteFor(priceUsdMicros, rate, feeRatePpm);

      expect(
        convertUsdMicrosToShannons({ priceUsdMicros, ckbRateMicroUsdCentsPerCkb: rate }),
        context,
      ).toEqual({
        ok: quote.priceShannons,
      });
      expect(
        checkInvoiceWithinQuote({ invoiceAmountShannons: quote.priceShannons, quote }),
        context,
      ).toEqual({
        ok: quote.priceShannons,
      });
      expect(
        checkInvoiceWithinQuote({ invoiceAmountShannons: quote.priceShannons + 1n, quote }),
        context,
      ).toEqual({
        refuse: "INVOICE_ABOVE_QUOTE",
      });
      expect(quote.totalShannons, context).toBe(quote.priceShannons + quote.feeShannons);

      const exactNumerator = priceUsdMicros * UNITS_PER_USD_MICRO_PER_CKB;
      expect(quote.priceShannons * rate >= exactNumerator, context).toBe(true);
      if (quote.priceShannons > 0n) {
        expect((quote.priceShannons - 1n) * rate < exactNumerator, context).toBe(true);
      }
    }
  });

  it("never asks more when the rate is higher", () => {
    const next = createRandom(SEED + 1n);
    for (let index = 0; index < CASES; index++) {
      const priceUsdMicros = next(100_000_001n);
      const lowRate = next(1_000_000_000_000n) + 1n;
      const highRate = lowRate + next(1_000_000_000n);
      const context = `seed ${String(SEED + 1n)} case ${String(index)}`;
      expect(
        quoteFor(priceUsdMicros, highRate, 0n).priceShannons <=
          quoteFor(priceUsdMicros, lowRate, 0n).priceShannons,
        context,
      ).toBe(true);
    }
  });
});

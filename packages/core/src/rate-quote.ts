import { quoteUse, type PriceConversionRefusalCode } from "#src/price-conversion.ts";

const MS_PER_SECOND = 1000;

/** A rate as a source reported it; the caller supplies the time it was observed. */
export type RateReading = {
  /** Micro US cents per CKB: 0.7 US cent per CKB is `700_000n`. */
  readonly ckbRateMicroUsdCentsPerCkb: bigint;
  readonly observedAtMs: number;
};

export const RATE_QUOTE_REFUSAL_CODES = [
  "RATE_STALE",
  "QUOTE_EXPIRED",
  "INVOICE_ABOVE_QUOTE",
] as const;
export type RateQuoteRefusalCode = (typeof RATE_QUOTE_REFUSAL_CODES)[number];

export type RateFreshness =
  | { readonly ok: RateReading }
  | { readonly refuse: "RATE_MISSING" | "RATE_NOT_POSITIVE" | "RATE_STALE" };

export type RateQuote = {
  readonly priceUsdMicros: bigint;
  readonly ckbRateMicroUsdCentsPerCkb: bigint;
  readonly rateObservedAtMs: number;
  /** What the invoice asks. */
  readonly priceShannons: bigint;
  /** The reseller's routing fee, an estimate paid on top of the invoice, never part of it. */
  readonly feeShannons: bigint;
  readonly totalShannons: bigint;
  readonly issuedAtMs: number;
  readonly validUntilMs: number;
};

export type RateQuoteResult =
  { readonly ok: RateQuote } | { readonly refuse: PriceConversionRefusalCode | "RATE_STALE" };

function assertWholeMs(name: string, value: number, minimum: number): void {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new RangeError(`${name} must be an integer of at least ${String(minimum)}`);
  }
}

export function checkRateFresh(input: {
  readonly reading: RateReading | undefined;
  readonly nowMs: number;
  readonly maxAgeMs: number;
}): RateFreshness {
  const { reading, nowMs, maxAgeMs } = input;
  assertWholeMs("maxAgeMs", maxAgeMs, 1);
  assertWholeMs("nowMs", nowMs, 0);
  if (reading === undefined) return { refuse: "RATE_MISSING" };
  if (reading.ckbRateMicroUsdCentsPerCkb <= 0n) return { refuse: "RATE_NOT_POSITIVE" };
  const ageMs = nowMs - reading.observedAtMs;
  // A reading from the future cannot be proven fresh.
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs >= maxAgeMs) return { refuse: "RATE_STALE" };
  return { ok: reading };
}

export function buildRateQuote(input: {
  readonly priceUsdMicros: bigint;
  readonly reading: RateReading | undefined;
  readonly feeRatePpm: bigint;
  readonly nowMs: number;
  readonly maxRateAgeMs: number;
  readonly validitySec: number;
}): RateQuoteResult {
  const { priceUsdMicros, reading, feeRatePpm, nowMs, maxRateAgeMs, validitySec } = input;
  assertWholeMs("validitySec", validitySec, 1);
  const fresh = checkRateFresh({ reading, nowMs, maxAgeMs: maxRateAgeMs });
  if ("refuse" in fresh) return fresh;
  const { ckbRateMicroUsdCentsPerCkb, observedAtMs } = fresh.ok;
  const priced = quoteUse({ priceUsdMicros, ckbRateMicroUsdCentsPerCkb, feeRatePpm });
  if ("refuse" in priced) return priced;
  return {
    ok: {
      priceUsdMicros,
      ckbRateMicroUsdCentsPerCkb,
      rateObservedAtMs: observedAtMs,
      ...priced.ok,
      issuedAtMs: nowMs,
      validUntilMs: nowMs + validitySec * MS_PER_SECOND,
    },
  };
}

export function checkQuoteValid(input: {
  readonly quote: RateQuote;
  readonly nowMs: number;
}): { readonly ok: RateQuote } | { readonly refuse: "QUOTE_EXPIRED" } {
  assertWholeMs("nowMs", input.nowMs, 0);
  return input.nowMs < input.quote.validUntilMs ? { ok: input.quote } : { refuse: "QUOTE_EXPIRED" };
}

// Only above is refused here; exact equality is `checkInvoice`'s rule.
export function checkInvoiceWithinQuote(input: {
  /** `undefined` for an invoice that lets the payer choose the amount. */
  readonly invoiceAmountShannons: bigint | undefined;
  readonly quote: RateQuote;
}): { readonly ok: bigint } | { readonly refuse: "INVOICE_ABOVE_QUOTE" } {
  const { invoiceAmountShannons, quote } = input;
  if (invoiceAmountShannons === undefined || invoiceAmountShannons > quote.priceShannons) {
    return { refuse: "INVOICE_ABOVE_QUOTE" };
  }
  return { ok: invoiceAmountShannons };
}

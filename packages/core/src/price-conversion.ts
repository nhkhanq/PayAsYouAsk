export const SHANNONS_PER_CKB = 100_000_000n;
/** Fiber's `tlc_fee_proportional_millionths` unit: 1_000_000 parts per million is 100%. */
export const FEE_RATE_PPM_DENOMINATOR = 1_000_000n;

// A use is priced in millionths of a US dollar, so a price below one cent is still exact.
export const USD_MICROS_PER_CENT = 10_000n;
// The rate is the price of one CKB in millionths of a US cent, so no fraction ever enters an amount.
const RATE_UNITS_PER_USD_MICRO = 100n;

// Ordered as the checks run: the first failure is the one reported.
export const PRICE_CONVERSION_REFUSAL_CODES = [
  "PRICE_NOT_INTEGER",
  "PRICE_NEGATIVE",
  "RATE_MISSING",
  "RATE_NOT_POSITIVE",
  "FEE_RATE_INVALID",
  "AMOUNT_NEGATIVE",
] as const;
export type PriceConversionRefusalCode = (typeof PRICE_CONVERSION_REFUSAL_CODES)[number];

export type PriceConversion =
  { readonly ok: bigint } | { readonly refuse: PriceConversionRefusalCode };

export type UseQuote = {
  /** What the invoice asks; the amount `checkInvoice` expects. */
  readonly priceShannons: bigint;
  /** The reseller's routing fee, paid on top of the invoice and never part of it. */
  readonly feeShannons: bigint;
  /** What the user's node spends. */
  readonly totalShannons: bigint;
};

export type UseQuoteResult =
  { readonly ok: UseQuote } | { readonly refuse: PriceConversionRefusalCode };

export function convertUsdMicrosToShannons(input: {
  readonly priceUsdMicros: bigint;
  /** `undefined` when the caller has no rate. 0.7 US cent per CKB is `700_000n`. */
  readonly ckbRateMicroUsdCentsPerCkb: bigint | undefined;
}): PriceConversion {
  const { priceUsdMicros, ckbRateMicroUsdCentsPerCkb: rate } = input;
  if (typeof priceUsdMicros !== "bigint") return { refuse: "PRICE_NOT_INTEGER" };
  if (priceUsdMicros < 0n) return { refuse: "PRICE_NEGATIVE" };
  if (rate === undefined) return { refuse: "RATE_MISSING" };
  if (typeof rate !== "bigint" || rate <= 0n) return { refuse: "RATE_NOT_POSITIVE" };
  return {
    ok: ceilDiv(priceUsdMicros * RATE_UNITS_PER_USD_MICRO * SHANNONS_PER_CKB, rate),
  };
}

export function convertUsdCentsToShannons(input: {
  readonly priceUsdCents: bigint;
  readonly ckbRateMicroUsdCentsPerCkb: bigint | undefined;
}): PriceConversion {
  const { priceUsdCents, ckbRateMicroUsdCentsPerCkb } = input;
  if (typeof priceUsdCents !== "bigint") return { refuse: "PRICE_NOT_INTEGER" };
  return convertUsdMicrosToShannons({
    priceUsdMicros: priceUsdCents * USD_MICROS_PER_CENT,
    ckbRateMicroUsdCentsPerCkb,
  });
}

// Fiber rounds a forwarding fee up: ceil(amount * ppm / 1_000_000). The node's own rounding is not yet run.
export function routingFeeShannons(input: {
  readonly amountShannons: bigint;
  readonly feeRatePpm: bigint;
}): PriceConversion {
  const { amountShannons, feeRatePpm } = input;
  if (typeof amountShannons !== "bigint" || amountShannons < 0n) {
    return { refuse: "AMOUNT_NEGATIVE" };
  }
  if (typeof feeRatePpm !== "bigint" || feeRatePpm < 0n || feeRatePpm > FEE_RATE_PPM_DENOMINATOR) {
    return { refuse: "FEE_RATE_INVALID" };
  }
  return { ok: ceilDiv(amountShannons * feeRatePpm, FEE_RATE_PPM_DENOMINATOR) };
}

export function quoteUse(input: {
  readonly priceUsdMicros: bigint;
  readonly ckbRateMicroUsdCentsPerCkb: bigint | undefined;
  readonly feeRatePpm: bigint;
}): UseQuoteResult {
  const price = convertUsdMicrosToShannons(input);
  if ("refuse" in price) return price;
  const fee = routingFeeShannons({ amountShannons: price.ok, feeRatePpm: input.feeRatePpm });
  if ("refuse" in fee) return fee;
  return {
    ok: {
      priceShannons: price.ok,
      feeShannons: fee.ok,
      totalShannons: price.ok + fee.ok,
    },
  };
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

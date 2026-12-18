import type { QuoteView } from "#src/shared/api/quote-view.ts";

const MICROS_PER_CENT = 10_000n;

/** What an amount is worth at the rate the listed prices use; undefined without a real rate. */
export function approxUsd(shannons: bigint, quote: QuoteView): string | undefined {
  if (quote.kind !== "ready" || quote.isSimulated) return undefined;
  const { priceUsdMicros, priceShannons } = quote.quote;
  if (priceUsdMicros <= 0n || priceShannons <= 0n) return undefined;
  const cents = (shannons * priceUsdMicros) / priceShannons / MICROS_PER_CENT;
  if (cents === 0n) return shannons > 0n ? "< $0.01" : "$0.00";
  const whole = (cents / 100n).toLocaleString("en-US");
  return `≈ $${whole}.${(cents % 100n).toString().padStart(2, "0")}`;
}

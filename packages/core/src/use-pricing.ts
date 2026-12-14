import { USD_MICROS_PER_CENT } from "#src/price-conversion.ts";

/** The longest prompt a use accepts, in UTF-8 bytes. */
export const PROMPT_MAX_BYTES = 4096;
/**
 * The longest prompt an app-building use accepts, since it carries the project's files. Such a use
 * is sold under a model name of its own and priced at this cap.
 */
export const APP_PROMPT_MAX_BYTES = 32_768;
// A token covers at least one byte, so a prompt has at most as many tokens as bytes. The template a
// provider wraps around one message is an estimate, not a measured count.
const PROMPT_TEMPLATE_TOKENS = 64;

/** The most input tokens a prompt of at most `promptMaxBytes` can cost: its price is set there. */
export function inputCapTokensFor(promptMaxBytes: number): number {
  return promptMaxBytes + PROMPT_TEMPLATE_TOKENS;
}

/** The most input tokens one use can cost: its price is set at this cap. */
export const INPUT_CAP_TOKENS = inputCapTokensFor(PROMPT_MAX_BYTES);

// Prices are set in steps of a hundredth of a cent, so every price shows exactly with two decimals.
const PRICE_STEP_USD_MICROS = 100n;
const TOKENS_PER_MILLION = 1_000_000n;
const PERCENT = 100n;

// Core has no runtime APIs, so the UTF-8 length is counted from code points. A lone surrogate is
// sent as U+FFFD, which is three bytes too.
export function promptByteLength(prompt: string): number {
  let bytes = 0;
  for (const char of prompt) {
    const codePoint = char.codePointAt(0) ?? 0;
    bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
  }
  return bytes;
}

export function isPromptWithinCap(prompt: string, maxBytes: number = PROMPT_MAX_BYTES): boolean {
  return promptByteLength(prompt) <= maxBytes;
}

function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

export function tokenCostUsdMicros(input: {
  readonly tokens: number;
  /** A provider's price: $0.50 per million tokens is `500_000n`. */
  readonly usdMicrosPerMillionTokens: bigint;
}): bigint {
  const { tokens, usdMicrosPerMillionTokens } = input;
  if (!Number.isSafeInteger(tokens) || tokens < 0 || usdMicrosPerMillionTokens < 0n) {
    throw new RangeError("tokens and the price per million tokens must not be negative");
  }
  return ceilDiv(BigInt(tokens) * usdMicrosPerMillionTokens, TOKENS_PER_MILLION);
}

/** The cost plus the markup, rounded up to the next hundredth of a cent: never below the cost. */
export function priceFromCost(input: {
  readonly costUsdMicros: bigint;
  readonly markupPercent: number;
}): bigint {
  const { costUsdMicros, markupPercent } = input;
  if (costUsdMicros <= 0n || !Number.isSafeInteger(markupPercent) || markupPercent < 0) {
    throw new RangeError("a cost must be above zero and a markup a whole percent of at least 0");
  }
  const marked = ceilDiv(costUsdMicros * (PERCENT + BigInt(markupPercent)), PERCENT);
  return ceilDiv(marked, PRICE_STEP_USD_MICROS) * PRICE_STEP_USD_MICROS;
}

/**
 * US cents with at most two decimals. A price rounds up, so it is never shown below the charge; a
 * balance rounds down, so it is never shown above what can be spent.
 */
export function formatUsdMicrosAsCents(usdMicros: bigint, rounding: "up" | "down" = "up"): string {
  if (usdMicros < 0n) throw new RangeError("an amount must not be negative");
  const hundredths =
    rounding === "up"
      ? ceilDiv(usdMicros, PRICE_STEP_USD_MICROS)
      : usdMicros / PRICE_STEP_USD_MICROS;
  const whole = hundredths / (USD_MICROS_PER_CENT / PRICE_STEP_USD_MICROS);
  const fraction = hundredths % (USD_MICROS_PER_CENT / PRICE_STEP_USD_MICROS);
  if (fraction === 0n) return whole.toString();
  return `${whole.toString()}.${fraction.toString().padStart(2, "0").replace(/0$/, "")}`;
}

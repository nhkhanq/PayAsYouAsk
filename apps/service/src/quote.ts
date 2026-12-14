import type { RateQuote } from "@payasyouask/core";

/** `priceUsdMicros`: what a use costs, in millionths of a US dollar. */
export type QuoteEntry = {
  readonly priceUsdMicros: bigint;
  readonly outputCapTokens: number;
  /** Set for a video model: the length of the clip the price buys, in seconds. */
  readonly videoSeconds?: number;
};
export type QuoteTable = ReadonlyMap<string, QuoteEntry>;
/** A use priced from a live rate: `priceShannons` is what the invoice asks. */
export type Quote = RateQuote & {
  readonly model: string;
  readonly outputCapTokens: number;
  readonly videoSeconds?: number;
};
export type QuoteRefusalCode = "MODEL_UNKNOWN" | "RATE_STALE" | "RATE_MISSING";
export type QuoteResult = { readonly ok: Quote } | { readonly refuse: QuoteRefusalCode };

// Simulated: a placeholder price of one cent, offered only while no provider is connected.
export const PLACEHOLDER_QUOTE_TABLE: QuoteTable = new Map([
  ["test-model", { priceUsdMicros: 10_000n, outputCapTokens: 1024 }],
  ["test-model:doc", { priceUsdMicros: 40_000n, outputCapTokens: 4096 }],
  ["test-model:app", { priceUsdMicros: 100_000n, outputCapTokens: 12_288 }],
]);

// Simulated: a placeholder image price of four cents; an image has no output tokens.
export const PLACEHOLDER_IMAGE_QUOTE_TABLE: QuoteTable = new Map([
  ["test-image-model", { priceUsdMicros: 40_000n, outputCapTokens: 0 }],
]);

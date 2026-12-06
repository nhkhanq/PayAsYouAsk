import type { RateQuote } from "@payasyouask/core";

export type QuoteEntry = { readonly priceUsdCents: bigint; readonly outputCapTokens: number };
export type QuoteTable = ReadonlyMap<string, QuoteEntry>;
/** A use priced from a live rate: `priceShannons` is what the invoice asks. */
export type Quote = RateQuote & { readonly model: string; readonly outputCapTokens: number };
export type QuoteRefusalCode = "MODEL_UNKNOWN" | "RATE_STALE" | "RATE_MISSING";
export type QuoteResult = { readonly ok: Quote } | { readonly refuse: QuoteRefusalCode };

// Simulated: a placeholder price in US cents until real prices are set.
export const PLACEHOLDER_QUOTE_TABLE: QuoteTable = new Map([
  ["test-model", { priceUsdCents: 1n, outputCapTokens: 1024 }],
]);

// Simulated: a placeholder image price; an image has no output tokens.
export const PLACEHOLDER_IMAGE_QUOTE_TABLE: QuoteTable = new Map([
  ["test-image-model", { priceUsdCents: 4n, outputCapTokens: 0 }],
]);

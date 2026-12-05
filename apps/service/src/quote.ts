export type QuoteEntry = { readonly priceShannons: bigint; readonly outputCapTokens: number };
export type QuoteTable = ReadonlyMap<string, QuoteEntry>;
export type Quote = QuoteEntry & { readonly model: string };
export type QuoteResult = { readonly ok: Quote } | { readonly refuse: "MODEL_UNKNOWN" };

// Simulated: a placeholder price until real prices (US cents converted to CKB) are set.
export const PLACEHOLDER_QUOTE_TABLE: QuoteTable = new Map([
  ["test-model", { priceShannons: 100_000_000n, outputCapTokens: 1024 }],
]);

// Simulated: a placeholder image price; an image has no output tokens.
export const PLACEHOLDER_IMAGE_QUOTE_TABLE: QuoteTable = new Map([
  ["test-image-model", { priceShannons: 200_000_000n, outputCapTokens: 0 }],
]);

export function quoteRequest(table: QuoteTable, model: string): QuoteResult {
  const entry = table.get(model);
  return entry === undefined ? { refuse: "MODEL_UNKNOWN" } : { ok: { model, ...entry } };
}

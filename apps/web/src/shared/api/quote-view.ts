import { DOCUMENT_SUFFIX, type ChatQuote } from "#src/shared/api/service-client.ts";

export type QuoteView =
  | { readonly kind: "loading" | "unavailable" | "not-configured" }
  | {
      readonly kind: "ready";
      readonly isSimulated: boolean;
      readonly quotes: readonly ChatQuote[];
      readonly model: string;
      readonly quote: ChatQuote;
      readonly documentQuotes?: readonly ChatQuote[];
      readonly appQuotes?: readonly ChatQuote[];
    };

export function documentQuoteOf(quote: QuoteView): ChatQuote | undefined {
  if (quote.kind !== "ready") return undefined;
  const name = `${quote.model}${DOCUMENT_SUFFIX}`;
  return quote.documentQuotes?.find((listed) => listed.model === name);
}

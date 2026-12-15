import { DOCUMENT_SUFFIX, type ChatQuote } from "#src/shared/api/service-client.ts";

export type QuoteView =
  | { readonly kind: "loading" | "unavailable" | "not-configured" }
  | {
      readonly kind: "ready";
      readonly isSimulated: boolean;
      readonly quotes: readonly ChatQuote[];
      readonly model: string;
      readonly quote: ChatQuote;
      /** Each model's long-document variant, apart from the models one can pick. */
      readonly documentQuotes?: readonly ChatQuote[];
      /** The app-building variants the service sells, apart from the models one can pick. */
      readonly appQuotes?: readonly ChatQuote[];
    };

/** What a long document from the picked model costs, if the service sells one. */
export function documentQuoteOf(quote: QuoteView): ChatQuote | undefined {
  if (quote.kind !== "ready") return undefined;
  const name = `${quote.model}${DOCUMENT_SUFFIX}`;
  return quote.documentQuotes?.find((listed) => listed.model === name);
}

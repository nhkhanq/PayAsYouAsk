import { rateReply, type Reply, RETRY_AFTER_SEC } from "#src/http/replies.ts";
import type { Route } from "#src/http/route.ts";
import type { ChannelRoutesResult } from "#src/payments/channel-routes.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { Quote } from "#src/pricing/quote.ts";

type QuoteView = Readonly<Record<string, string | number>>;

export const quoteView = (quote: Quote): QuoteView => ({
  model: quote.model,
  // An image has no output tokens, so a model capped at none is an image model.
  kind: quote.outputCapTokens === 0 ? "image" : "chat",
  // A video is sold on the image path; a client that knows videos shows it as one.
  ...(quote.videoSeconds === undefined ? {} : { media: "video", videoSeconds: quote.videoSeconds }),
  priceUsdMicros: String(quote.priceUsdMicros),
  priceShannons: String(quote.priceShannons),
  // An estimate of the reseller's routing fee, paid on top of the invoice by the payer's node.
  feeShannons: String(quote.feeShannons),
  totalShannons: String(quote.totalShannons),
  rate: String(quote.ckbRateMicroUsdCentsPerCkb),
  quotedAtMs: quote.issuedAtMs,
  validUntilMs: quote.validUntilMs,
});

export function quotesReply(book: QuoteBook, model: string | null): Reply {
  const body = (quotes: readonly Quote[]): Reply["body"] => ({
    simulated: book.isSimulated,
    quotes: quotes.map(quoteView),
  });
  if (model !== null && !book.has(model)) return { status: 404, body: { error: "MODEL_UNKNOWN" } };
  const listed = book.list();
  if ("refuse" in listed) return rateReply(listed.refuse);
  const shown = model === null ? listed.ok : listed.ok.filter((quote) => quote.model === model);
  return { status: 200, body: body(shown) };
}

export function quotesRoute(quotes: QuoteBook): Route {
  return ({ request, path, query }) =>
    request.method === "GET" && path === "/v1/quotes"
      ? quotesReply(quotes, new URLSearchParams(query).get("model"))
      : undefined;
}

export function channelRoutesRoute(readRoutes: () => Promise<ChannelRoutesResult>): Route {
  return async ({ request, path }) => {
    if (request.method !== "GET" || path !== "/v1/routes") return undefined;
    const result = await readRoutes();
    if ("ok" in result) return { status: 200, body: { routes: result.ok } };
    return {
      status: 503,
      body: { error: result.wait },
      headers: { "retry-after": String(RETRY_AFTER_SEC) },
    };
  };
}

import { baseModelOf, isAppModel, isDocumentModel } from "#src/shared/api/service-client.ts";

export type ListedPrice = { readonly usdMicros: bigint; readonly totalShannons: bigint };

export type ChatPrices = {
  readonly model: string;
  readonly message?: ListedPrice;
  readonly document?: ListedPrice;
  readonly app?: ListedPrice;
};

export type MediaPrice = {
  readonly model: string;
  readonly price: ListedPrice;
  readonly videoSeconds?: number;
};

export type ListedPrices = {
  readonly chat: readonly ChatPrices[];
  readonly media: readonly MediaPrice[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && /^\d{1,30}$/.test(value) ? BigInt(value) : undefined;

const variantOf = (model: string): "message" | "document" | "app" => {
  if (isAppModel(model)) return "app";
  return isDocumentModel(model) ? "document" : "message";
};

/** One row per chat model, its variants side by side, in the order the service lists them. */
export function readListedPrices(body: unknown): ListedPrices {
  const chat = new Map<string, ChatPrices>();
  const media: MediaPrice[] = [];
  const quotes = isRecord(body) && Array.isArray(body.quotes) ? (body.quotes as unknown[]) : [];
  for (const quote of quotes) {
    if (!isRecord(quote) || typeof quote.model !== "string") continue;
    const usdMicros = amountOf(quote.priceUsdMicros);
    const totalShannons = amountOf(quote.totalShannons);
    if (usdMicros === undefined || totalShannons === undefined) continue;
    const price = { usdMicros, totalShannons };
    if (quote.kind === "image") {
      const { videoSeconds } = quote;
      media.push({
        model: quote.model,
        price,
        ...(typeof videoSeconds === "number" ? { videoSeconds } : {}),
      });
    } else if (quote.kind === "chat") {
      const model = baseModelOf(quote.model);
      chat.set(model, { ...(chat.get(model) ?? { model }), [variantOf(quote.model)]: price });
    }
  }
  return { chat: [...chat.values()], media };
}

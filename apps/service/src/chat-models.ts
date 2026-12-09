import type { MaxTokensField } from "#src/openai-compatible-chat-provider.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteEntry, type QuoteTable } from "#src/quote.ts";

export type ChatModel = QuoteEntry & {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly maxTokensField: MaxTokensField;
};

export type OfferedChatModel = QuoteEntry & {
  readonly name: string;
  readonly simulated: boolean;
  /** `undefined` for a simulated model, answered without a provider. */
  readonly connection: { readonly model: ChatModel; readonly providerApiKey: string } | undefined;
};

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// Simulated: placeholder prices until real ones are set from provider costs. TODO(#37)
// The model ids and the max-tokens field are confirmed by `smoke:chat`, not by a local source.
export const CHAT_MODELS: readonly ChatModel[] = [
  {
    name: "fast-chat",
    providerName: "openrouter",
    providerModelId: "openai/gpt-4o-mini",
    baseUrl: OPENROUTER_BASE_URL,
    maxTokensField: "max_tokens",
    priceUsdCents: 1n,
    outputCapTokens: 1024,
  },
  {
    name: "premium-chat",
    providerName: "openrouter",
    providerModelId: "openai/gpt-4o",
    baseUrl: OPENROUTER_BASE_URL,
    maxTokensField: "max_tokens",
    priceUsdCents: 5n,
    outputCapTokens: 1024,
  },
];

/** The simulated models, plus every model whose provider has a key. */
export function offeredChatModels(
  table: readonly ChatModel[],
  providerApiKeys: Readonly<Record<string, string>>,
): readonly OfferedChatModel[] {
  const simulated = [...PLACEHOLDER_QUOTE_TABLE].map(([name, entry]): OfferedChatModel => ({
    ...entry,
    name,
    simulated: true,
    connection: undefined,
  }));
  const connected = table.flatMap((model): OfferedChatModel[] => {
    const providerApiKey = Object.hasOwn(providerApiKeys, model.providerName)
      ? providerApiKeys[model.providerName]
      : undefined;
    if (providerApiKey === undefined) return [];
    const { name, priceUsdCents, outputCapTokens } = model;
    return [
      {
        name,
        priceUsdCents,
        outputCapTokens,
        simulated: false,
        connection: { model, providerApiKey },
      },
    ];
  });
  return [...simulated, ...connected];
}

export function chatQuoteTable(offered: readonly OfferedChatModel[]): QuoteTable {
  return new Map(
    offered.map(({ name, priceUsdCents, outputCapTokens }) => [
      name,
      { priceUsdCents, outputCapTokens },
    ]),
  );
}

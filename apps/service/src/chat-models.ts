import { INPUT_CAP_TOKENS, priceFromCost, tokenCostUsdMicros } from "@payasyouask/core";
import type { MaxTokensField } from "#src/openai-compatible-chat-provider.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteEntry, type QuoteTable } from "#src/quote.ts";

export type ChatModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly maxTokensField: MaxTokensField;
  /** Fields sent with every request, such as turning off reasoning that would eat the output cap. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  readonly outputCapTokens: number;
  /** The provider's price: $0.10 per million input tokens is `100_000n`. */
  readonly inputUsdMicrosPerMillionTokens: bigint;
  readonly outputUsdMicrosPerMillionTokens: bigint;
};

export type OfferedChatModel = QuoteEntry & {
  readonly name: string;
  readonly simulated: boolean;
  /** `undefined` for a simulated model, answered without a provider. */
  readonly connection: { readonly model: ChatModel; readonly providerApiKey: string } | undefined;
};

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// Provider prices as OpenRouter's model list (GET /api/v1/models) gave them on 2026-12-12. The
// model ids and the max-tokens field are confirmed by `smoke:chat`, not by a local source. Haiku 5.5
// reasons by default on OpenRouter and its reasoning tokens count against max_tokens: at a cap of 16
// they took all 16 and the answer was empty, so reasoning is turned off. Sonnet 5.5 refuses that
// ("Reasoning is mandatory"), so it reasons at minimal effort.
export const CHAT_MODELS: readonly ChatModel[] = [
  {
    name: "fast-chat",
    providerName: "openrouter",
    providerModelId: "anthropic/claude-haiku-5.5",
    baseUrl: OPENROUTER_BASE_URL,
    maxTokensField: "max_tokens",
    extraBody: { reasoning: { enabled: false } },
    outputCapTokens: 1024,
    inputUsdMicrosPerMillionTokens: 100_000n,
    outputUsdMicrosPerMillionTokens: 500_000n,
  },
  {
    name: "premium-chat",
    providerName: "openrouter",
    providerModelId: "anthropic/claude-sonnet-5.5",
    baseUrl: OPENROUTER_BASE_URL,
    maxTokensField: "max_tokens",
    extraBody: { reasoning: { effort: "minimal" } },
    outputCapTokens: 1024,
    inputUsdMicrosPerMillionTokens: 2_000_000n,
    outputUsdMicrosPerMillionTokens: 10_000_000n,
  },
];

/** What the provider charges at most for one use: a prompt at its cap and an answer at its cap. */
export function chatCostAtCapUsdMicros(model: ChatModel): bigint {
  return (
    tokenCostUsdMicros({
      tokens: INPUT_CAP_TOKENS,
      usdMicrosPerMillionTokens: model.inputUsdMicrosPerMillionTokens,
    }) +
    tokenCostUsdMicros({
      tokens: model.outputCapTokens,
      usdMicrosPerMillionTokens: model.outputUsdMicrosPerMillionTokens,
    })
  );
}

const providerKeyOf = (
  providerApiKeys: Readonly<Record<string, string>>,
  providerName: string,
): string | undefined =>
  Object.hasOwn(providerApiKeys, providerName) ? providerApiKeys[providerName] : undefined;

/** Every model whose provider has a key; the simulated test-model only when there is none. */
export function offeredChatModels(
  table: readonly ChatModel[],
  providerApiKeys: Readonly<Record<string, string>>,
  markupPercent: number,
): readonly OfferedChatModel[] {
  const connected = table.flatMap((model): OfferedChatModel[] => {
    const providerApiKey = providerKeyOf(providerApiKeys, model.providerName);
    if (providerApiKey === undefined) return [];
    return [
      {
        name: model.name,
        priceUsdMicros: priceFromCost({
          costUsdMicros: chatCostAtCapUsdMicros(model),
          markupPercent,
        }),
        outputCapTokens: model.outputCapTokens,
        simulated: false,
        connection: { model, providerApiKey },
      },
    ];
  });
  if (connected.length > 0) return connected;
  return [...PLACEHOLDER_QUOTE_TABLE].map(([name, entry]) => ({
    ...entry,
    name,
    simulated: true,
    connection: undefined,
  }));
}

export function chatQuoteTable(offered: readonly OfferedChatModel[]): QuoteTable {
  return new Map(
    offered.map(({ name, priceUsdMicros, outputCapTokens }) => [
      name,
      { priceUsdMicros, outputCapTokens },
    ]),
  );
}

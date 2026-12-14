import { INPUT_CAP_TOKENS, priceFromCost, tokenCostUsdMicros } from "@payasyouask/core";
import type { MaxTokensField } from "#src/openai-compatible-chat-provider.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteEntry, type QuoteTable } from "#src/quote.ts";

export type ReasoningSetting = { readonly enabled: false } | { readonly effort: "minimal" };

export type ChatModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly maxTokensField: MaxTokensField;
  /** Fields sent with every request, such as turning off reasoning that would eat the output cap. */
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** What `extraBody` asks of reasoning, kept so a new price can rebuild it. */
  readonly reasoning?: ReasoningSetting | undefined;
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

/** A model name ending in this answers at the document cap: a long document in one paid use. */
export const DOCUMENT_SUFFIX = ":doc";
export const DOCUMENT_OUTPUT_CAP_TOKENS = 4096;

/**
 * Each model, then the same model for a long document: the same provider and per-token prices
 * under its own name, with a larger output cap and a price set at that cap. The cap travels in the
 * token like any other, so a short price never buys a long answer.
 */
export function withDocumentVariants(models: readonly ChatModel[]): ChatModel[] {
  return models.flatMap((model) => [
    model,
    {
      ...model,
      name: `${model.name}${DOCUMENT_SUFFIX}`,
      outputCapTokens: DOCUMENT_OUTPUT_CAP_TOKENS,
    },
  ]);
}

// Provider prices as OpenRouter's model list (GET /api/v1/models) gave them on 2026-12-13. The
// first is the default free-try model. Each id and its reasoning setting is confirmed by
// `smoke:chat` with a real key. Reasoning tokens count against max_tokens, so reasoning is off where
// the model allows it and minimal where it is mandatory. Every request carries `max_price` at these
// prices: OpenRouter refuses it rather than route to a dearer provider. Left out: Grok 4.7, which
// reasoned past a cap of 16, and Qwen 3.8 Flash, which billed past its listed price.
export function openRouterChatModel(
  name: string,
  providerModelId: string,
  inputUsdMicrosPerMillionTokens: bigint,
  outputUsdMicrosPerMillionTokens: bigint,
  reasoning: ReasoningSetting | undefined,
): ChatModel {
  return {
    name,
    providerName: "openrouter",
    providerModelId,
    baseUrl: OPENROUTER_BASE_URL,
    maxTokensField: "max_tokens",
    extraBody: {
      ...(reasoning === undefined ? {} : { reasoning }),
      provider: {
        max_price: {
          prompt: Number(inputUsdMicrosPerMillionTokens) / 1e6,
          completion: Number(outputUsdMicrosPerMillionTokens) / 1e6,
        },
      },
    },
    reasoning,
    outputCapTokens: 1024,
    inputUsdMicrosPerMillionTokens,
    outputUsdMicrosPerMillionTokens,
  };
}

const OFF = { enabled: false } as const;
const MINIMAL = { effort: "minimal" } as const;

export const CHAT_MODELS: readonly ChatModel[] = [
  openRouterChatModel("claude-haiku-5.5", "anthropic/claude-haiku-5.5", 100_000n, 500_000n, OFF),
  openRouterChatModel(
    "deepseek-v4.1-flash",
    "deepseek/deepseek-v4.1-flash",
    150_000n,
    200_000n,
    OFF,
  ),
  openRouterChatModel("gpt-5.6-luna", "openai/gpt-5.6-luna", 200_000n, 1_200_000n, OFF),
  openRouterChatModel("llama-4-maverick", "meta-llama/llama-4-maverick", 350_000n, 1_000_000n, OFF),
  openRouterChatModel("command-a-plus", "cohere/command-a-plus", 300_000n, 1_500_000n, MINIMAL),
  // Answered by Google first when GEMINI_API_KEYS is set: on a free-tier key it was the fastest
  // Gemini (first byte under 1 s) and does not think without a reasoning field, which it refuses to
  // turn off (2026-12-14). Its OpenRouter route is not yet confirmed by `smoke:chat`.
  openRouterChatModel(
    "gemini-3.5-flash-lite",
    "google/gemini-3.5-flash-lite",
    300_000n,
    2_500_000n,
    undefined,
  ),
  openRouterChatModel(
    "deepseek-v4-pro",
    "deepseek/deepseek-v4-pro-0813",
    550_000n,
    2_000_000n,
    OFF,
  ),
  openRouterChatModel(
    "mistral-large-4",
    "mistralai/mistral-large-4-0",
    700_000n,
    2_100_000n,
    MINIMAL,
  ),
  openRouterChatModel("minimax-m4", "minimax/minimax-m4", 800_000n, 3_100_000n, MINIMAL),
  openRouterChatModel("gemini-3.8-flash", "google/gemini-3.8-flash", 825_000n, 4_125_000n, MINIMAL),
  openRouterChatModel("gpt-5.4-mini", "openai/gpt-5.4-mini", 750_000n, 4_500_000n, OFF),
  openRouterChatModel("glm-5.4", "z-ai/glm-5.4", 1_400_000n, 4_400_000n, MINIMAL),
  openRouterChatModel("kimi-k3", "moonshotai/kimi-k3", 1_500_000n, 7_500_000n, OFF),
  openRouterChatModel("qwen3.8-max", "qwen/qwen3.8-max-0902", 2_000_000n, 6_000_000n, MINIMAL),
  openRouterChatModel(
    "claude-sonnet-5.5",
    "anthropic/claude-sonnet-5.5",
    2_000_000n,
    10_000_000n,
    MINIMAL,
  ),
  openRouterChatModel("gpt-5.6-terra", "openai/gpt-5.6-terra", 2_000_000n, 12_000_000n, OFF),
  openRouterChatModel(
    "gemini-3.1-pro",
    "google/gemini-3.1-pro-preview",
    2_000_000n,
    12_000_000n,
    MINIMAL,
  ),
  openRouterChatModel(
    "claude-opus-5.5",
    "anthropic/claude-opus-5.5",
    4_000_000n,
    20_000_000n,
    MINIMAL,
  ),
  openRouterChatModel("gpt-5.5", "openai/gpt-5.5", 5_000_000n, 30_000_000n, OFF),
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

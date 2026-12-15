import {
  APP_PROMPT_MAX_BYTES,
  inputCapTokensFor,
  priceFromCost,
  PROMPT_MAX_BYTES,
  tokenCostUsdMicros,
} from "@payasyouask/core";
import type { MaxTokensField } from "#src/chat/openai-compatible-chat-provider.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteEntry, type QuoteTable } from "#src/pricing/quote.ts";

export type ReasoningSetting = { readonly enabled: false } | { readonly effort: "minimal" };

export type ChatModel = {
  readonly name: string;
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly maxTokensField: MaxTokensField;
  readonly extraBody?: Readonly<Record<string, unknown>>;
  /** What `extraBody` asks of reasoning, kept so a new price can rebuild it. */
  readonly reasoning?: ReasoningSetting | undefined;
  readonly outputCapTokens: number;
  readonly promptMaxBytes?: number;
  /** The provider's price: $0.10 per million input tokens is `100_000n`. */
  readonly inputUsdMicrosPerMillionTokens: bigint;
  readonly outputUsdMicrosPerMillionTokens: bigint;
};

export type OfferedChatModel = QuoteEntry & {
  readonly name: string;
  readonly simulated: boolean;
  readonly connection: { readonly model: ChatModel; readonly providerApiKey: string } | undefined;
};

export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

/** A model name ending in this answers at the document cap: a long document in one paid use. */
export const DOCUMENT_SUFFIX = ":doc";
export const DOCUMENT_OUTPUT_CAP_TOKENS = 4096;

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

export const APP_SUFFIX = ":app";
export const APP_OUTPUT_CAP_TOKENS = 12_288;
export const APP_MODEL_NAMES: ReadonlySet<string> = new Set([
  "claude-haiku-5.5",
  "deepseek-v4.1-flash",
  "deepseek-v4-pro",
  "gpt-5.4-mini",
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "kimi-k3",
  "claude-sonnet-5.5",
  "gemini-3.1-pro",
]);

export const promptMaxBytesOf = (name: string): number =>
  name.endsWith(APP_SUFFIX) ? APP_PROMPT_MAX_BYTES : PROMPT_MAX_BYTES;

export function withUseVariants(models: readonly ChatModel[]): ChatModel[] {
  return withDocumentVariants(models).flatMap((model) =>
    APP_MODEL_NAMES.has(model.name)
      ? [
          model,
          {
            ...model,
            name: `${model.name}${APP_SUFFIX}`,
            outputCapTokens: APP_OUTPUT_CAP_TOKENS,
            promptMaxBytes: APP_PROMPT_MAX_BYTES,
          },
        ]
      : [model],
  );
}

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

export function chatCostAtCapUsdMicros(model: ChatModel): bigint {
  return (
    tokenCostUsdMicros({
      tokens: inputCapTokensFor(model.promptMaxBytes ?? PROMPT_MAX_BYTES),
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

import { priceFromCost } from "@payasyouask/core";
import { OPENROUTER_BASE_URL } from "#src/chat/chat-models.ts";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  type QuoteEntry,
  type QuoteTable,
} from "#src/pricing/quote.ts";

export type ImageModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  /**
   * The fields below are sent only where the model lists them, so each image is billed at one fixed
   * variant: `resolution` and `quality` pick it, `outputFormat` the encoding. A model that lists none
   * picks its own size and format at a single price.
   */
  readonly resolution: string | undefined;
  readonly quality: string | undefined;
  readonly outputFormat: "jpeg" | "png" | "webp" | undefined;
  /** The provider's price for one image of that variant. */
  readonly costUsdMicros: bigint;
};

export type OfferedImageModel = QuoteEntry & {
  readonly name: string;
  readonly simulated: boolean;
  readonly connection: { readonly model: ImageModel; readonly providerApiKey: string } | undefined;
};

// Per-image prices and accepted fields as OpenRouter's image endpoints list
// (GET /api/v1/images/models/<id>/endpoints) gave them on 2026-12-13. Only models billed a fixed
// price per image are offered: a model billed per output token has no cost known before it runs.
// Each request is confirmed by `smoke:image`, which also compares the billed cost with this one.
export function openRouterImage(
  name: string,
  providerModelId: string,
  costUsdMicros: bigint,
  fields: Partial<Pick<ImageModel, "resolution" | "quality" | "outputFormat">> = {},
): ImageModel {
  return {
    name,
    providerName: "openrouter",
    providerModelId,
    baseUrl: OPENROUTER_BASE_URL,
    resolution: fields.resolution,
    quality: fields.quality,
    outputFormat: fields.outputFormat,
    costUsdMicros,
  };
}

export const IMAGE_MODELS: readonly ImageModel[] = [
  openRouterImage("flux-3-klein", "black-forest-labs/flux-3-image-klein", 9_000n, {
    resolution: "1K",
    outputFormat: "jpeg",
  }),
  openRouterImage("recraft-v4.1-flash", "recraft/recraft-v4.1-flash", 7_000n),
  openRouterImage("muse-image", "meta/muse-image", 10_000n, { outputFormat: "jpeg" }),
  openRouterImage("flux-3.1", "black-forest-labs/flux-3-1-image", 15_000n, {
    resolution: "1K",
    quality: "high",
    outputFormat: "jpeg",
  }),
  openRouterImage("krea-2-turbo", "krea/krea-2-medium-turbo", 15_000n, { resolution: "1K" }),
  openRouterImage("seedream-5-flash", "bytedance-seed/seedream-5-0-flash", 18_000n, {
    resolution: "1K",
    outputFormat: "jpeg",
  }),
  openRouterImage("qwen-image-2.1-turbo", "qwen/qwen-image-2.1-turbo", 18_400n, {
    resolution: "1K",
  }),
  openRouterImage("seedream-5.5", "bytedance-seed/seedream-5-5", 20_000n, {
    resolution: "1K",
    outputFormat: "jpeg",
  }),
  openRouterImage("qwen-image-3", "qwen/qwen-image-3", 30_000n, { resolution: "1K" }),
  openRouterImage("recraft-v4.1", "recraft/recraft-v4.1", 35_000n),
  openRouterImage("grok-imagine-2", "x-ai/grok-imagine-image-2.0", 40_000n, {
    resolution: "1K",
    quality: "low",
  }),
  openRouterImage("seedream-5-pro", "bytedance-seed/seedream-5-0-pro", 45_000n, {
    resolution: "1K",
    outputFormat: "jpeg",
  }),
  openRouterImage("flux-3", "black-forest-labs/flux-3-image", 48_000n, { resolution: "1K" }),
];

/** Every model whose provider has a key; the simulated test-image-model only when there is none. */
export function offeredImageModels(
  table: readonly ImageModel[],
  providerApiKeys: Readonly<Record<string, string>>,
  markupPercent: number,
): readonly OfferedImageModel[] {
  const connected = table.flatMap((model): OfferedImageModel[] => {
    const providerApiKey = Object.hasOwn(providerApiKeys, model.providerName)
      ? providerApiKeys[model.providerName]
      : undefined;
    if (providerApiKey === undefined) return [];
    return [
      {
        name: model.name,
        priceUsdMicros: priceFromCost({ costUsdMicros: model.costUsdMicros, markupPercent }),
        outputCapTokens: 0,
        simulated: false,
        connection: { model, providerApiKey },
      },
    ];
  });
  if (connected.length > 0) return connected;
  return [...PLACEHOLDER_IMAGE_QUOTE_TABLE].map(([name, entry]) => ({
    ...entry,
    name,
    simulated: true,
    connection: undefined,
  }));
}

export function imageQuoteTable(offered: readonly OfferedImageModel[]): QuoteTable {
  return new Map(
    offered.map(({ name, priceUsdMicros, outputCapTokens }) => [
      name,
      { priceUsdMicros, outputCapTokens },
    ]),
  );
}

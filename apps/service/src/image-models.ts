import { priceFromCost } from "@payasyouask/core";
import { OPENROUTER_BASE_URL } from "#src/chat-models.ts";
import { PLACEHOLDER_IMAGE_QUOTE_TABLE, type QuoteEntry, type QuoteTable } from "#src/quote.ts";

export type ImageModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  /** Asked for every image, so each one costs the same. */
  readonly resolution: string;
  /** `undefined` where the model takes no `output_format` and picks its own (FLUX 3 sends PNG). */
  readonly outputFormat: "jpeg" | "png" | "webp" | undefined;
  /** The provider's price for one image at `resolution`. */
  readonly costUsdMicros: bigint;
};

export type OfferedImageModel = QuoteEntry & {
  readonly name: string;
  readonly simulated: boolean;
  readonly connection: { readonly model: ImageModel; readonly providerApiKey: string } | undefined;
};

// Per-image prices as OpenRouter's image endpoints list (GET /api/v1/images/models/<id>/endpoints)
// gave them on 2026-12-12. A request is confirmed by `smoke:image`, not by a local source.
export const IMAGE_MODELS: readonly ImageModel[] = [
  {
    name: "fast-image",
    providerName: "openrouter",
    providerModelId: "black-forest-labs/flux-3-image-klein",
    baseUrl: OPENROUTER_BASE_URL,
    resolution: "1K",
    outputFormat: "jpeg",
    costUsdMicros: 9_000n,
  },
  {
    name: "premium-image",
    providerName: "openrouter",
    providerModelId: "black-forest-labs/flux-3-image",
    baseUrl: OPENROUTER_BASE_URL,
    resolution: "1K",
    outputFormat: undefined,
    costUsdMicros: 48_000n,
  },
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

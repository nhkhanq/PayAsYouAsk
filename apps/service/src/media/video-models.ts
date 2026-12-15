import { priceFromCost } from "@payasyouask/core";
import { OPENROUTER_BASE_URL } from "#src/chat/chat-models.ts";
import type { QuoteEntry, QuoteTable } from "#src/pricing/quote.ts";

/** One fixed clip, so every clip of it costs the same. */
export type VideoModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly durationSec: number;
  readonly resolution: string;
  readonly aspectRatio: string;
  readonly generateAudio: boolean | undefined;
  /** The per-second price times `durationSec`. */
  readonly costUsdMicros: bigint;
};

export type OfferedVideoModel = QuoteEntry & {
  readonly name: string;
  readonly videoSeconds: number;
  readonly connection: { readonly model: VideoModel; readonly providerApiKey: string };
};

// Per-second prices OpenRouter listed on 2026-12-14, not yet confirmed by a paid generation.
export function openRouterVideo(
  name: string,
  providerModelId: string,
  costUsdMicrosPerSecond: bigint,
  clip: Pick<VideoModel, "durationSec" | "resolution" | "aspectRatio" | "generateAudio">,
): VideoModel {
  return {
    name,
    providerName: "openrouter",
    providerModelId,
    baseUrl: OPENROUTER_BASE_URL,
    ...clip,
    costUsdMicros: costUsdMicrosPerSecond * BigInt(clip.durationSec),
  };
}

export const VIDEO_MODELS: readonly VideoModel[] = [
  openRouterVideo("grok-video-lite", "x-ai/grok-imagine-video-1.5-lite", 20_000n, {
    durationSec: 4,
    resolution: "480p",
    aspectRatio: "16:9",
    generateAudio: undefined,
  }),
  openRouterVideo("veo-3.1-lite", "google/veo-3.1-lite", 50_000n, {
    durationSec: 4,
    resolution: "720p",
    aspectRatio: "16:9",
    generateAudio: true,
  }),
  openRouterVideo("veo-3.1-fast", "google/veo-3.1-fast", 100_000n, {
    durationSec: 4,
    resolution: "720p",
    aspectRatio: "16:9",
    generateAudio: true,
  }),
];

/** There is no simulated video: without a provider key, none is offered. */
export function offeredVideoModels(
  table: readonly VideoModel[],
  providerApiKeys: Readonly<Record<string, string>>,
  markupPercent: number,
): readonly OfferedVideoModel[] {
  return table.flatMap((model): OfferedVideoModel[] => {
    const providerApiKey = Object.hasOwn(providerApiKeys, model.providerName)
      ? providerApiKeys[model.providerName]
      : undefined;
    if (providerApiKey === undefined) return [];
    return [
      {
        name: model.name,
        priceUsdMicros: priceFromCost({ costUsdMicros: model.costUsdMicros, markupPercent }),
        outputCapTokens: 0,
        videoSeconds: model.durationSec,
        connection: { model, providerApiKey },
      },
    ];
  });
}

export function videoQuoteTable(offered: readonly OfferedVideoModel[]): QuoteTable {
  return new Map(
    offered.map(({ name, priceUsdMicros, videoSeconds }) => [
      name,
      { priceUsdMicros, outputCapTokens: 0, videoSeconds },
    ]),
  );
}

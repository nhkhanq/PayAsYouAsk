import { priceFromCost } from "@payasyouask/core";
import { OPENROUTER_BASE_URL } from "#src/chat/chat-models.ts";
import type { QuoteEntry, QuoteTable } from "#src/pricing/quote.ts";

/** One fixed clip: its length, size and sound are set here, so every clip of it costs the same. */
export type VideoModel = {
  readonly name: string;
  /** Lowercase, as in `PROVIDER_<NAME>_API_KEY`. */
  readonly providerName: string;
  readonly providerModelId: string;
  readonly baseUrl: string;
  readonly durationSec: number;
  readonly resolution: string;
  readonly aspectRatio: string;
  /** Sent only where the model takes it; `undefined` leaves the field out. */
  readonly generateAudio: boolean | undefined;
  /** The provider's price for one clip: its per-second price times `durationSec`. */
  readonly costUsdMicros: bigint;
};

export type OfferedVideoModel = QuoteEntry & {
  readonly name: string;
  readonly videoSeconds: number;
  readonly connection: { readonly model: VideoModel; readonly providerApiKey: string };
};

// Per-second prices as OpenRouter's video list (GET /api/v1/videos/models) gave them on
// 2026-12-14 for the size and sound asked: Grok Imagine Video 1.5 Lite 2 cents a second at 480p;
// Veo 3.1 Lite $0.05 and Veo 3.1 Fast $0.10 a second at 720p with audio. Not yet confirmed by a
// paid generation: `smoke:video` compares the billed cost with these.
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

/** Every model whose provider has a key. There is no simulated video: without a key, none. */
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

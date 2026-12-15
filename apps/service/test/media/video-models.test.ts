import { describe, expect, it } from "vitest";
import {
  offeredVideoModels,
  VIDEO_MODELS,
  videoQuoteTable,
  type VideoModel,
} from "#src/media/video-models.ts";

const MARKUP_PERCENT = 20;

describe("VIDEO_MODELS", () => {
  it("names each model once and fixes each clip's length, size and price", () => {
    const names = VIDEO_MODELS.map((model) => model.name);
    expect(new Set(names).size).toBe(names.length);
    for (const model of VIDEO_MODELS) {
      expect(new URL(model.baseUrl).protocol).toBe("https:");
      expect(model.name).toMatch(/^[A-Za-z0-9._/-]{1,64}$/);
      expect(Number.isInteger(model.durationSec)).toBe(true);
      expect(model.durationSec).toBeGreaterThan(0);
      expect(model.costUsdMicros > 0n).toBe(true);
    }
  });

  it("prices a clip at its per-second price times its length", () => {
    const veoLite = VIDEO_MODELS.find((model) => model.name === "veo-3.1-lite");
    // $0.05 a second at 720p with audio, for 4 seconds.
    expect(veoLite?.costUsdMicros).toBe(200_000n);
  });
});

describe("offeredVideoModels", () => {
  it("offers nothing without the provider's key, and no simulated video", () => {
    expect(offeredVideoModels(VIDEO_MODELS, {}, MARKUP_PERCENT)).toEqual([]);
  });

  it("prices each clip at its cost plus the markup, with its length", () => {
    const offered = offeredVideoModels(VIDEO_MODELS, { openrouter: "k" }, MARKUP_PERCENT);
    expect(offered.map((model) => [model.name, model.priceUsdMicros, model.videoSeconds])).toEqual([
      ["grok-video-lite", 96_000n, 4],
      ["veo-3.1-lite", 240_000n, 4],
      ["veo-3.1-fast", 480_000n, 4],
    ]);
    expect(offered[0]?.connection.providerApiKey).toBe("k");
  });

  it("lists each offered clip in the quote table with no output tokens and its length", () => {
    const [first] = VIDEO_MODELS;
    if (first === undefined) throw new Error("expected a video model");
    const model: VideoModel = { ...first, name: "clip", costUsdMicros: 10_000n };
    const table = videoQuoteTable(offeredVideoModels([model], { openrouter: "k" }, 0));
    expect(table.get("clip")).toEqual({
      priceUsdMicros: 10_000n,
      outputCapTokens: 0,
      videoSeconds: 4,
    });
  });
});

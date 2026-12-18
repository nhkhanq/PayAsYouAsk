import { describe, expect, it } from "vitest";
import { IMAGE_MODELS, imageQuoteTable, offeredImageModels } from "#src/media/image-models.ts";

describe("IMAGE_MODELS", () => {
  it("names each model once, with an https URL and a cost above zero", () => {
    const names = IMAGE_MODELS.map((model) => model.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain("test-image-model");
    for (const model of IMAGE_MODELS) {
      expect(new URL(model.baseUrl).protocol).toBe("https:");
      expect(model.costUsdMicros > 0n).toBe(true);
    }
  });
});

describe("offeredImageModels", () => {
  it("offers only the simulated test-image-model without a provider key", () => {
    expect(offeredImageModels(IMAGE_MODELS, {}, 20)).toEqual([
      {
        name: "test-image-model",
        priceUsdMicros: 40_000n,
        outputCapTokens: 0,
        simulated: true,
        connection: undefined,
      },
    ]);
  });

  it("prices each image at its cost plus the markup, and then offers no simulated one", () => {
    const offered = offeredImageModels(IMAGE_MODELS, { openrouter: "k" }, 20);
    expect(offered.map((model) => [model.name, model.priceUsdMicros, model.simulated])).toEqual([
      ["flux-3-klein", 10800n, false],
      ["recraft-v4.1-flash", 8400n, false],
      ["muse-image", 12000n, false],
      ["flux-3.1", 18000n, false],
      ["krea-2-turbo", 18000n, false],
      ["seedream-5-flash", 21600n, false],
      ["qwen-image-2.1-turbo", 22100n, false],
      ["seedream-5.5", 24000n, false],
      ["qwen-image-3", 36000n, false],
      ["recraft-v4.1", 42000n, false],
      ["grok-imagine-2", 48000n, false],
      ["seedream-5-pro", 54000n, false],
      ["flux-3", 57600n, false],
    ]);
    for (const model of offered) {
      const cost = model.connection?.model.costUsdMicros ?? 0n;
      expect(model.priceUsdMicros * 100n).toBeGreaterThanOrEqual(cost * 120n);
    }
    expect(imageQuoteTable(offered).get("flux-3-klein")).toEqual({
      priceUsdMicros: 10_800n,
      outputCapTokens: 0,
    });
  });
});

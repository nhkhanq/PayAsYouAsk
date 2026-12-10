import { describe, expect, it } from "vitest";
import { CHAT_MODELS, chatQuoteTable, offeredChatModels } from "#src/chat-models.ts";

const MODEL_NAME_PATTERN = /^[A-Za-z0-9._/-]{1,64}$/;

describe("CHAT_MODELS", () => {
  it("gives each model an https URL, a whole cap of 1 to 32768 and a price", () => {
    for (const model of CHAT_MODELS) {
      expect(new URL(model.baseUrl).protocol).toBe("https:");
      expect(Number.isInteger(model.outputCapTokens)).toBe(true);
      expect(model.outputCapTokens).toBeGreaterThanOrEqual(1);
      expect(model.outputCapTokens).toBeLessThanOrEqual(32_768);
      expect(model.priceUsdCents > 0n).toBe(true);
      expect(model.name).toMatch(MODEL_NAME_PATTERN);
      expect(model.providerName).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it("names each model once, and never test-model", () => {
    const names = CHAT_MODELS.map((model) => model.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).not.toContain("test-model");
  });
});

describe("offeredChatModels", () => {
  it("offers only the simulated test-model without a provider key", () => {
    const offered = offeredChatModels(CHAT_MODELS, {});
    expect(offered).toEqual([
      {
        name: "test-model",
        priceUsdCents: 1n,
        outputCapTokens: 1024,
        simulated: true,
        connection: undefined,
      },
    ]);
  });

  it("adds every model of a provider whose key is set", () => {
    const offered = offeredChatModels(CHAT_MODELS, { openrouter: "key" });
    const expected = CHAT_MODELS.filter((model) => model.providerName === "openrouter");
    expect(offered.map((model) => model.name)).toEqual([
      "test-model",
      ...expected.map((model) => model.name),
    ]);
    expect(offered.filter((model) => !model.simulated)).toHaveLength(expected.length);
  });

  it("ignores keys of providers no model uses", () => {
    expect(offeredChatModels(CHAT_MODELS, { example: "key" })).toHaveLength(1);
  });
});

describe("chatQuoteTable", () => {
  it("prices each offered model with its cap", () => {
    const table = chatQuoteTable(offeredChatModels(CHAT_MODELS, { openrouter: "key" }));
    for (const model of CHAT_MODELS) {
      expect(table.get(model.name)).toEqual({
        priceUsdCents: model.priceUsdCents,
        outputCapTokens: model.outputCapTokens,
      });
    }
  });
});

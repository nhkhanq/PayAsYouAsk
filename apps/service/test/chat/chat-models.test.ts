import { APP_PROMPT_MAX_BYTES, INPUT_CAP_TOKENS, PROMPT_MAX_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  APP_MODEL_NAMES,
  APP_OUTPUT_CAP_TOKENS,
  CHAT_MODELS,
  chatCostAtCapUsdMicros,
  chatQuoteTable,
  offeredChatModels,
  DOCUMENT_OUTPUT_CAP_TOKENS,
  promptMaxBytesOf,
  withDocumentVariants,
  withUseVariants,
} from "#src/chat/chat-models.ts";

const MODEL_NAME_PATTERN = /^[A-Za-z0-9._/-]{1,64}$/;
const MARKUP_PERCENT = 20;

describe("CHAT_MODELS", () => {
  it("gives each model an https URL, a whole cap of 1 to 32768 and provider prices", () => {
    for (const model of CHAT_MODELS) {
      expect(new URL(model.baseUrl).protocol).toBe("https:");
      expect(Number.isInteger(model.outputCapTokens)).toBe(true);
      expect(model.outputCapTokens).toBeGreaterThanOrEqual(1);
      expect(model.outputCapTokens).toBeLessThanOrEqual(32_768);
      expect(model.inputUsdMicrosPerMillionTokens > 0n).toBe(true);
      expect(model.outputUsdMicrosPerMillionTokens > 0n).toBe(true);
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

describe("chatCostAtCapUsdMicros", () => {
  it("costs a prompt at its cap plus an answer at its cap", () => {
    const [fast] = CHAT_MODELS;
    if (fast === undefined) throw new Error("expected a model");
    // $0.10 and $0.50 per million tokens.
    expect(INPUT_CAP_TOKENS).toBe(4160);
    expect(chatCostAtCapUsdMicros(fast)).toBe(416n + 512n);
  });
});

describe("withDocumentVariants", () => {
  it("adds each model again for a long document, priced at the larger cap", () => {
    const models = withDocumentVariants(CHAT_MODELS);
    expect(models).toHaveLength(2 * CHAT_MODELS.length);
    const [base, document] = models;
    expect(document).toMatchObject({
      name: `${base?.name ?? ""}:doc`,
      providerModelId: base?.providerModelId,
      outputUsdMicrosPerMillionTokens: base?.outputUsdMicrosPerMillionTokens,
      outputCapTokens: DOCUMENT_OUTPUT_CAP_TOKENS,
    });
    const offered = offeredChatModels(models, { openrouter: "key" }, MARKUP_PERCENT);
    for (const model of models) {
      const listed = offered.find((entry) => entry.name === model.name);
      expect(listed?.outputCapTokens).toBe(model.outputCapTokens);
      // Never below what the provider may bill at this model's own cap.
      expect(listed?.priceUsdMicros).toBeGreaterThanOrEqual(chatCostAtCapUsdMicros(model));
    }
    const priceOf = (name: string) => offered.find((entry) => entry.name === name)?.priceUsdMicros;
    expect(priceOf(`${base?.name ?? ""}:doc`)).toBeGreaterThan(priceOf(base?.name ?? "") ?? 0n);
  });
});

describe("withUseVariants", () => {
  it("adds an app variant only for the models listed for building apps", () => {
    const models = withUseVariants(CHAT_MODELS);
    const apps = models.filter((model) => model.name.endsWith(":app"));
    expect(apps.map((model) => model.name.slice(0, -4)).sort()).toEqual(
      CHAT_MODELS.map((model) => model.name)
        .filter((name) => APP_MODEL_NAMES.has(name))
        .sort(),
    );
    expect(apps.length).toBeGreaterThan(0);
    expect(models.filter((model) => model.name.endsWith(":doc"))).toHaveLength(CHAT_MODELS.length);
  });

  it("sells an app use at its larger prompt and answer caps, never below that cost", () => {
    const models = withUseVariants(CHAT_MODELS);
    const app = models.find((model) => model.name === "claude-haiku-5.5:app");
    const base = models.find((model) => model.name === "claude-haiku-5.5");
    expect(app).toMatchObject({
      providerModelId: base?.providerModelId,
      outputCapTokens: APP_OUTPUT_CAP_TOKENS,
      promptMaxBytes: APP_PROMPT_MAX_BYTES,
    });
    if (app === undefined || base === undefined) return;
    const sameAnswerCap = { ...base, outputCapTokens: APP_OUTPUT_CAP_TOKENS };
    expect(chatCostAtCapUsdMicros(app)).toBeGreaterThan(chatCostAtCapUsdMicros(sameAnswerCap));
    const offered = offeredChatModels(models, { openrouter: "key" }, MARKUP_PERCENT);
    const listed = offered.find((entry) => entry.name === app.name);
    expect(listed?.priceUsdMicros).toBeGreaterThanOrEqual(chatCostAtCapUsdMicros(app));
    expect(listed?.outputCapTokens).toBe(APP_OUTPUT_CAP_TOKENS);
  });

  it("gives the larger prompt cap to app model names only", () => {
    expect(promptMaxBytesOf("claude-haiku-5.5:app")).toBe(APP_PROMPT_MAX_BYTES);
    expect(promptMaxBytesOf("claude-haiku-5.5")).toBe(PROMPT_MAX_BYTES);
    expect(promptMaxBytesOf("claude-haiku-5.5:doc")).toBe(PROMPT_MAX_BYTES);
    expect(promptMaxBytesOf("auto")).toBe(PROMPT_MAX_BYTES);
  });
});

describe("offeredChatModels", () => {
  it("offers only the simulated test-model without a provider key", () => {
    expect(offeredChatModels(CHAT_MODELS, {}, MARKUP_PERCENT)).toEqual([
      {
        name: "test-model",
        priceUsdMicros: 10_000n,
        outputCapTokens: 1024,
        simulated: true,
        connection: undefined,
      },
      {
        name: "test-model:doc",
        priceUsdMicros: 40_000n,
        outputCapTokens: 4096,
        simulated: true,
        connection: undefined,
      },
      {
        name: "test-model:app",
        priceUsdMicros: 100_000n,
        outputCapTokens: 12_288,
        simulated: true,
        connection: undefined,
      },
    ]);
  });

  it("offers every model of a provider whose key is set, and then no simulated one", () => {
    const offered = offeredChatModels(CHAT_MODELS, { openrouter: "key" }, MARKUP_PERCENT);
    expect(offered.map((model) => model.name)).toEqual(CHAT_MODELS.map((model) => model.name));
    expect(offered.every((model) => !model.simulated)).toBe(true);
  });

  it("ignores keys of providers no model uses", () => {
    expect(offeredChatModels(CHAT_MODELS, { example: "key" }, MARKUP_PERCENT)).toHaveLength(3);
  });

  it("never sells a use below its cost at the caps plus the markup", () => {
    for (const markupPercent of [0, 20, 50]) {
      for (const offered of offeredChatModels(CHAT_MODELS, { openrouter: "k" }, markupPercent)) {
        const model = offered.connection?.model;
        if (model === undefined) throw new Error("expected a provider model");
        const cost = chatCostAtCapUsdMicros(model);
        expect(offered.priceUsdMicros * 100n).toBeGreaterThanOrEqual(
          cost * BigInt(100 + markupPercent),
        );
      }
    }
  });

  it("prices each model at its cost at the caps plus a 20% markup, rounded up", () => {
    const prices = offeredChatModels(CHAT_MODELS, { openrouter: "k" }, MARKUP_PERCENT).map(
      (model) => [model.name, model.priceUsdMicros],
    );
    expect(prices).toEqual([
      ["claude-haiku-5.5", 1200n],
      ["deepseek-v4.1-flash", 1000n],
      ["gpt-5.6-luna", 2500n],
      ["llama-4-maverick", 3000n],
      ["command-a-plus", 3400n],
      ["gemini-3.5-flash-lite", 4600n],
      ["deepseek-v4-pro", 5300n],
      ["mistral-large-4", 6100n],
      ["minimax-m4", 7900n],
      ["gemini-3.8-flash", 9200n],
      ["gpt-5.4-mini", 9300n],
      ["glm-5.4", 12400n],
      ["kimi-k3", 16800n],
      ["qwen3.8-max", 17400n],
      ["claude-sonnet-5.5", 22300n],
      ["gpt-5.6-terra", 24800n],
      ["gemini-3.1-pro", 24800n],
      ["claude-opus-5.5", 44600n],
      ["gpt-5.5", 61900n],
    ]);
  });
});

describe("chatQuoteTable", () => {
  it("prices each offered model with its cap", () => {
    const offered = offeredChatModels(CHAT_MODELS, { openrouter: "key" }, MARKUP_PERCENT);
    const table = chatQuoteTable(offered);
    for (const model of offered) {
      expect(table.get(model.name)).toEqual({
        priceUsdMicros: model.priceUsdMicros,
        outputCapTokens: model.outputCapTokens,
      });
    }
  });
});

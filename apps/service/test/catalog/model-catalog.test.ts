import { describe, expect, it } from "vitest";
import { CHAT_MODELS, chatCostAtCapUsdMicros, openRouterChatModel } from "#src/chat/chat-models.ts";
import { openRouterImage } from "#src/media/image-models.ts";
import {
  CHAT_MODELS_PER_MAKER,
  chatCatalog,
  imageCandidates,
  imageModelFromEndpoints,
  parseModelList,
  scaledUsd,
} from "#src/catalog/model-catalog.ts";

const NOW_MS = Date.UTC(2026, 11, 13);
const DAY_SEC = 24 * 3600;
const RULES = { nowMs: NOW_MS, blocked: new Set<string>() };

function listed(
  id: string,
  prompt: string,
  completion: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    created: NOW_MS / 1000 - DAY_SEC,
    pricing: { prompt, completion },
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    supported_parameters: ["max_tokens", "reasoning"],
    ...extra,
  };
}

const list = (...entries: Record<string, unknown>[]) => parseModelList({ data: entries });

describe("scaledUsd", () => {
  it("scales a decimal string exactly and rounds anything below the scale up", () => {
    expect(scaledUsd("0.0000001", 12)).toBe(100_000n);
    expect(scaledUsd("0.000002", 12)).toBe(2_000_000n);
    expect(scaledUsd("0.009", 6)).toBe(9_000n);
    expect(scaledUsd("0.00000526946107784431", 12)).toBe(5_269_462n);
    expect(scaledUsd("0", 12)).toBe(0n);
  });

  it("refuses an exponent, a sign or text", () => {
    for (const value of ["1e-7", "-0.1", "", "free", "0.1.2"]) {
      expect(scaledUsd(value, 12)).toBeUndefined();
    }
  });
});

describe("parseModelList", () => {
  it("skips entries that do not parse", () => {
    expect(parseModelList({ data: [null, { id: 3 }, { id: "a/b" }] })).toEqual([]);
    expect(parseModelList("not json")).toEqual([]);
  });
});

describe("chatCatalog", () => {
  const haiku = CHAT_MODELS[0];
  if (haiku === undefined) throw new Error("expected a curated model");

  it("prices a curated model from the list, keeping its name and reasoning setting", () => {
    const [model] = chatCatalog(
      list(listed(haiku.providerModelId, "0.0000002", "0.000001")),
      [haiku],
      RULES,
    );
    expect(model).toMatchObject({
      name: haiku.name,
      inputUsdMicrosPerMillionTokens: 200_000n,
      outputUsdMicrosPerMillionTokens: 1_000_000n,
      reasoning: haiku.reasoning,
      extraBody: {
        reasoning: haiku.reasoning,
        provider: { max_price: { prompt: 0.2, completion: 1 } },
      },
    });
  });

  it("drops a curated model the list no longer has, or one that is blocked", () => {
    expect(chatCatalog(list(), [haiku], RULES)).toEqual([]);
    const blocked = { nowMs: NOW_MS, blocked: new Set([haiku.name]) };
    expect(
      chatCatalog(list(listed(haiku.providerModelId, "0.0000001", "0.0000005")), [haiku], blocked),
    ).toEqual([]);
  });

  it("adds the newest few of a known maker, with minimal reasoning where the model takes it", () => {
    const entries = [0, 1, 2, 3, 4].map((age) =>
      listed(`openai/model-${String(age)}`, "0.0000001", "0.000001", {
        created: NOW_MS / 1000 - (age + 1) * DAY_SEC,
      }),
    );
    const offered = chatCatalog(list(...entries), [], RULES);
    expect(offered.map((model) => model.name)).toEqual(
      ["model-0", "model-1", "model-2"].slice(0, CHAT_MODELS_PER_MAKER),
    );
    expect(offered[0]?.extraBody).toMatchObject({ reasoning: { effort: "minimal" } });
  });

  it("sends no reasoning field to a model that does not list it", () => {
    const [model] = chatCatalog(
      list(listed("meta-llama/plain", "0.0000001", "0.000001", { supported_parameters: [] })),
      [],
      RULES,
    );
    expect(model?.extraBody).not.toHaveProperty("reasoning");
  });

  it("leaves out what the price formula cannot cover or what is not one prompt and one answer", () => {
    const refused = [
      listed("unknown-maker/model", "0.0000001", "0.000001"),
      listed("openai/model:free", "0.0000001", "0.000001"),
      listed("openai/old", "0.0000001", "0.000001", { created: NOW_MS / 1000 - 400 * DAY_SEC }),
      listed("openai/per-request", "0.0000001", "0.000001", {
        pricing: { prompt: "0.0000001", completion: "0.000001", request: "0.005" },
      }),
      listed("openai/reasoning-priced", "0.0000001", "0.000001", {
        pricing: { prompt: "0.0000001", completion: "0.000001", internal_reasoning: "0.00001" },
      }),
      listed("deepseek/model-0813", "0.0000001", "0.000001"),
      listed("openai/model-codex", "0.0000001", "0.000001"),
      listed("openai/free", "0", "0"),
      listed("openai/dynamic", "-1", "-1"),
      listed("openai/makes-images", "0.0000001", "0.000001", {
        architecture: { input_modalities: ["text"], output_modalities: ["image", "text"] },
      }),
      listed("perplexity/sonar-pro", "0.000003", "0.000015"),
      listed("meta-llama/llama-guard-5", "0.0000001", "0.0000001"),
      listed("openai/gpt-pro", "0.00003", "0.00018"),
    ];
    expect(chatCatalog(list(...refused), [], RULES)).toEqual([]);
  });

  it("ignores a web search price and a reasoning price no higher than the output price", () => {
    const [model] = chatCatalog(
      list(
        listed("google/flash", "0.0000001", "0.000004", {
          pricing: {
            prompt: "0.0000001",
            completion: "0.000004",
            web_search: "0.014",
            internal_reasoning: "0.000004",
          },
        }),
      ),
      [],
      RULES,
    );
    expect(model?.outputUsdMicrosPerMillionTokens).toBe(4_000_000n);
  });

  it("never offers a use whose cost at the caps is above 10 US cents", () => {
    for (const model of chatCatalog(
      list(listed("openai/a", "0.00001", "0.00005"), listed("openai/b", "0.00002", "0.0001")),
      [],
      RULES,
    )) {
      expect(chatCostAtCapUsdMicros(model)).toBeLessThanOrEqual(100_000n);
    }
  });

  it("skips a discovered model whose name is taken by one already offered", () => {
    const curated = openRouterChatModel("same", "anthropic/same", 100_000n, 500_000n, undefined);
    const offered = chatCatalog(
      list(
        listed("anthropic/same", "0.0000001", "0.0000005"),
        listed("openai/same", "0.0000001", "0.0000005"),
      ),
      [curated],
      RULES,
    );
    expect(offered.map((model) => model.name)).toEqual(["same"]);
  });
});

const endpoints = (...entries: Record<string, unknown>[]) => ({ endpoints: entries });
const endpoint = (
  pricing: Record<string, unknown>[],
  parameters: Record<string, readonly string[]> = {},
): Record<string, unknown> => ({
  pricing,
  supported_parameters: Object.fromEntries(
    Object.entries(parameters).map(([key, values]) => [key, { type: "enum", values }]),
  ),
});
const out = (costUsd: number, variant?: string, unit = "image") => ({
  billable: "output_image",
  unit,
  cost_usd: costUsd,
  ...(variant === undefined ? {} : { variant }),
});

describe("imageModelFromEndpoints", () => {
  it("asks for 1K and JPEG where offered, at the 1k price", () => {
    const model = imageModelFromEndpoints(
      "maker/one",
      endpoints(
        endpoint([out(0.008, "768"), out(0.009, "1k"), out(0.014, "2k")], {
          resolution: ["768", "1K", "2K"],
          output_format: ["png", "jpeg"],
        }),
      ),
      undefined,
      new Set(),
    );
    expect(model).toMatchObject({
      name: "one",
      resolution: "1K",
      quality: undefined,
      outputFormat: "jpeg",
      costUsdMicros: 9_000n,
    });
  });

  it("asks for the low quality at its 1k price when the model has qualities", () => {
    const model = imageModelFromEndpoints(
      "maker/q",
      endpoints(
        endpoint([out(0.04, "low_1k"), out(0.06, "medium_1k"), out(0.06, "low_2k")], {
          resolution: ["1K", "2K"],
          quality: ["low", "medium"],
        }),
      ),
      undefined,
      new Set(),
    );
    expect(model).toMatchObject({ resolution: "1K", quality: "low", costUsdMicros: 40_000n });
  });

  it("falls back to the unnamed price when no 1k variant is listed, ignoring feature variants", () => {
    for (const variant of ["high_resolution", "style_references", "moodboards"]) {
      const model = imageModelFromEndpoints(
        "maker/plain",
        endpoints(endpoint([out(0.02), out(0.035, variant)], { resolution: ["1K"] })),
        undefined,
        new Set(),
      );
      expect(model?.costUsdMicros).toBe(20_000n);
    }
  });

  it("takes the dearest endpoint, so any route is covered", () => {
    const model = imageModelFromEndpoints(
      "maker/two",
      endpoints(endpoint([out(0.01)]), endpoint([out(0.012)])),
      undefined,
      new Set(),
    );
    expect(model?.costUsdMicros).toBe(12_000n);
  });

  it("refuses a model billed per token or per megapixel, a free one, a dear one, or no endpoint", () => {
    const refused = [
      endpoints(endpoint([out(0.00003, undefined, "token")])),
      endpoints(endpoint([out(0.014)]), endpoint([out(0.014, undefined, "megapixel")])),
      endpoints(endpoint([out(0)])),
      endpoints(endpoint([out(0.2)])),
      endpoints(endpoint([out(0.015, "high_1k")], { resolution: ["1K"], quality: ["high"] })),
      endpoints(),
      "not json",
    ];
    for (const body of refused) {
      expect(imageModelFromEndpoints("maker/x", body, undefined, new Set())).toBeUndefined();
    }
  });

  it("keeps a curated model's name and fields and prices its variant", () => {
    const curated = openRouterImage("flux-3.1", "black-forest-labs/flux-3-1-image", 1n, {
      resolution: "1K",
      quality: "high",
      outputFormat: "jpeg",
    });
    const model = imageModelFromEndpoints(
      curated.providerModelId,
      endpoints(endpoint([out(0.0075, "low_1k"), out(0.015, "high_1k")])),
      curated,
      new Set(),
    );
    expect(model).toMatchObject({ name: "flux-3.1", quality: "high", costUsdMicros: 15_000n });
  });
});

describe("imageCandidates", () => {
  it("asks for the curated models and the newest few of each known maker", () => {
    const image = (id: string, ageDays: number) =>
      listed(id, "0", "0", {
        created: NOW_MS / 1000 - ageDays * DAY_SEC,
        architecture: { input_modalities: ["text"], output_modalities: ["image"] },
      });
    const curated = openRouterImage("c", "recraft/curated", 7_000n);
    const ids = imageCandidates(
      list(
        image("recraft/curated", 1),
        image("recraft/a", 1),
        image("recraft/b", 2),
        image("recraft/c", 3),
        image("unknown/z", 1),
        image("recraft/d:batch", 1),
      ),
      [curated],
      RULES,
    );
    expect(ids).toEqual(["recraft/curated", "recraft/a", "recraft/b"]);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import {
  chatCostAtCapUsdMicros,
  openRouterChatModel,
  type ChatModel,
} from "#src/chat/chat-models.ts";
import { createSimulatedChatProvider } from "#src/chat/chat-provider.ts";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";
import { openRouterImage } from "#src/media/image-models.ts";
import {
  createChatProbe,
  createLiveTables,
  createModelCatalogUpdater,
} from "#src/catalog/live-models.ts";

const NOW_MS = Date.UTC(2026, 11, 13);
const BASE = "https://router.example/api/v1";
const CHAT = openRouterChatModel("chat-a", "maker/chat-a", 100_000n, 500_000n, { enabled: false });
const IMAGE = openRouterImage("image-a", "recraft/image-a", 7_000n);

const chatEntry = (id: string, prompt: string, completion: string) => ({
  id,
  created: NOW_MS / 1000 - 3600,
  pricing: { prompt, completion },
  architecture: { input_modalities: ["text"], output_modalities: ["text"] },
  supported_parameters: ["reasoning"],
});
const imageEntry = (id: string) => ({
  id,
  created: NOW_MS / 1000 - 3600,
  pricing: {},
  architecture: { input_modalities: ["text"], output_modalities: ["image"] },
});
const imageEndpoints = (costUsd: number) => ({
  endpoints: [{ pricing: [{ billable: "output_image", unit: "image", cost_usd: costUsd }] }],
});

type Answers = Record<string, unknown>;

function setup(
  answers: Answers = {},
  probeChat: (model: ChatModel) => Promise<boolean> = () => Promise.resolve(true),
) {
  const tables = createLiveTables();
  const responses: Answers = { ...answers };
  const fetchMock = vi.fn((url: string) => {
    const path = url.slice(BASE.length);
    if (!(path in responses)) return Promise.resolve(new Response("{}", { status: 503 }));
    return Promise.resolve(new Response(JSON.stringify(responses[path]), { status: 200 }));
  });
  const routesBuilt: string[] = [];
  const costHooks = new Map<string, (costUsd: number) => void>();
  const onDisabled = vi.fn();
  const onError = vi.fn();
  const onChange = vi.fn();
  const probe = vi.fn(probeChat);
  const onProbeFailed = vi.fn();
  const updater = createModelCatalogUpdater({
    tables,
    baseUrl: BASE,
    providerApiKey: "key",
    markupPercent: 20,
    curatedChat: [CHAT],
    curatedImages: [IMAGE],
    blocked: new Set(["maker/blocked"]),
    keptImageNames: new Set(["veo-3.1-lite"]),
    chatRouteFor: (model: ChatModel, onCost): ChatRoute => {
      routesBuilt.push(model.name);
      costHooks.set(model.name, onCost);
      return {
        provider: createSimulatedChatProvider(),
        providerModelId: model.providerModelId,
        simulated: false,
      };
    },
    imageGenerator: createSimulatedImageGenerator(),
    fetch: fetchMock as unknown as typeof fetch,
    now: () => NOW_MS,
    timeoutMs: 1000,
    onChange,
    onDisabled,
    onError,
    probeChat: probe,
    onProbeFailed,
  });
  return {
    tables,
    responses,
    updater,
    routesBuilt,
    costHooks,
    onDisabled,
    onError,
    onChange,
    probe,
    onProbeFailed,
  };
}

const priceOf = (tables: ReturnType<typeof createLiveTables>, name: string) =>
  tables.allPrices.get(name)?.priceUsdMicros;

describe("createModelCatalogUpdater", () => {
  it("offers the curated models at once, before any list is read", () => {
    const { tables } = setup();
    expect([...tables.chatPrices.keys()]).toEqual(["chat-a", "chat-a:doc"]);
    expect([...tables.imagePrices.keys()]).toEqual(["image-a"]);
    expect([...tables.allPrices.keys()]).toEqual(["chat-a", "chat-a:doc", "image-a"]);
    expect(tables.chatRoutes.has("chat-a")).toBe(true);
    expect(tables.imageRoutes.get("image-a")?.providerApiKey).toBe("key");
    expect(priceOf(tables, "image-a")).toBe(8_400n);
  });

  it("adds new models, reprices changed ones and takes delisted ones off sale, keeping routes", async () => {
    const { tables, responses, updater, routesBuilt, onChange } = setup({
      "/models": {
        data: [
          chatEntry("maker/chat-a", "0.0000002", "0.000001"),
          chatEntry("openai/new-chat", "0.0000001", "0.0000005"),
          chatEntry("maker/blocked", "0.0000001", "0.0000005"),
        ],
      },
      "/models?output_modalities=image": { data: [imageEntry("recraft/image-a")] },
      "/images/models/recraft/image-a/endpoints": imageEndpoints(0.01),
    });
    const before = priceOf(tables, "chat-a");
    await updater.refresh();
    expect([...tables.chatPrices.keys()]).toEqual([
      "chat-a",
      "chat-a:doc",
      "new-chat",
      "new-chat:doc",
    ]);
    expect(priceOf(tables, "chat-a")).toBeGreaterThan(before ?? 0n);
    expect(priceOf(tables, "image-a")).toBe(12_000n);
    // A new price means a new route: the price cap travels with each request.
    expect(routesBuilt).toEqual([
      "chat-a",
      "chat-a:doc",
      "chat-a",
      "chat-a:doc",
      "new-chat",
      "new-chat:doc",
    ]);
    expect(onChange).toHaveBeenCalledWith("chat", {
      added: ["new-chat", "new-chat:doc"],
      repriced: ["chat-a", "chat-a:doc"],
      removed: [],
    });

    responses["/models"] = { data: [chatEntry("openai/new-chat", "0.0000001", "0.0000005")] };
    await updater.refresh();
    expect([...tables.chatPrices.keys()]).toEqual(["new-chat", "new-chat:doc"]);
    expect(tables.allPrices.has("chat-a")).toBe(false);
    expect(tables.chatRoutes.has("chat-a")).toBe(true);
  });

  it("never takes off sale a video it was told to keep, which no image list names", async () => {
    const { tables, updater } = setup({
      "/models": { data: [chatEntry("maker/chat-a", "0.0000001", "0.0000005")] },
      "/models?output_modalities=image": { data: [imageEntry("recraft/image-a")] },
      "/images/models/recraft/image-a/endpoints": imageEndpoints(0.007),
    });
    const video = { priceUsdMicros: 240_000n, outputCapTokens: 0, videoSeconds: 4 };
    tables.imagePrices.set("veo-3.1-lite", video);
    tables.allPrices.set("veo-3.1-lite", video);
    tables.imagePrices.set("gone-video", video);
    await updater.refresh();
    expect(tables.imagePrices.get("veo-3.1-lite")).toEqual(video);
    expect(tables.allPrices.get("veo-3.1-lite")).toEqual(video);
    // Anything else no list names is still taken off sale.
    expect(tables.imagePrices.has("gone-video")).toBe(false);
  });

  it("tries each new chat model once before offering it, and never offers one that failed", async () => {
    const list = {
      "/models": {
        data: [
          chatEntry("maker/chat-a", "0.0000001", "0.0000005"),
          chatEntry("openai/works", "0.0000001", "0.0000005"),
          chatEntry("google/broken", "0.0000001", "0.0000005"),
        ],
      },
    };
    const { tables, updater, probe, onProbeFailed } = setup(list, (model) =>
      Promise.resolve(model.name !== "broken"),
    );
    await updater.refresh();
    await updater.refresh();
    expect([...tables.chatPrices.keys()]).toEqual(["chat-a", "chat-a:doc", "works", "works:doc"]);
    expect(probe.mock.calls.map(([model]) => model.name)).toEqual(["works", "broken"]);
    expect(onProbeFailed).toHaveBeenCalledWith("broken");
  });

  it("changes nothing when a list cannot be read or gives no model", async () => {
    const { tables, responses, updater, onError } = setup();
    await updater.refresh();
    responses["/models"] = { data: [] };
    await updater.refresh();
    expect([...tables.allPrices.keys()]).toEqual(["chat-a", "chat-a:doc", "image-a"]);
    expect(onError).toHaveBeenCalled();
  });

  it("keeps every image model when one endpoints list cannot be read", async () => {
    const { tables, updater } = setup({
      "/models": { data: [chatEntry("maker/chat-a", "0.0000001", "0.0000005")] },
      "/models?output_modalities=image": {
        data: [imageEntry("recraft/image-a"), imageEntry("recraft/new-image")],
      },
      "/images/models/recraft/new-image/endpoints": imageEndpoints(0.01),
    });
    await updater.refresh();
    expect([...tables.imagePrices.keys()]).toEqual(["image-a"]);
  });

  it("takes a chat model off sale after one use billed above its cost at the caps", async () => {
    const { tables, updater, costHooks, onDisabled, responses } = setup();
    const cost = chatCostAtCapUsdMicros(CHAT);
    costHooks.get("chat-a")?.(Number(cost) / 1e6);
    expect(tables.chatPrices.has("chat-a")).toBe(true);
    costHooks.get("chat-a")?.((Number(cost) + 1) / 1e6);
    expect(tables.chatPrices.has("chat-a")).toBe(false);
    expect(tables.allPrices.has("chat-a")).toBe(false);
    expect(onDisabled).toHaveBeenCalledWith("chat-a", cost + 1n, cost);
    // A later list does not bring it back.
    responses["/models"] = { data: [chatEntry("maker/chat-a", "0.0000001", "0.0000005")] };
    await updater.refresh();
    expect(tables.chatPrices.has("chat-a")).toBe(false);
  });

  it("checks a document use against the document cap, and takes off sale only the variant billed past it", () => {
    const { tables, costHooks, onDisabled } = setup();
    const shortCost = chatCostAtCapUsdMicros(CHAT);
    const documentCost = chatCostAtCapUsdMicros({ ...CHAT, outputCapTokens: 4096 });
    // A long answer may bill past the short cap: it was paid at the document cap.
    costHooks.get("chat-a:doc")?.(Number(shortCost + 1n) / 1e6);
    expect(tables.chatPrices.has("chat-a:doc")).toBe(true);
    costHooks.get("chat-a:doc")?.(Number(documentCost + 1n) / 1e6);
    expect(tables.chatPrices.has("chat-a:doc")).toBe(false);
    expect(onDisabled).toHaveBeenCalledWith("chat-a:doc", documentCost + 1n, documentCost);
    expect(tables.chatPrices.has("chat-a")).toBe(true);
  });

  it("takes an image model off sale when billed above the cost its price is set from", () => {
    const { tables, updater, onDisabled } = setup();
    updater.recordImageCost("image-a", 0.007);
    expect(tables.imagePrices.has("image-a")).toBe(true);
    updater.recordImageCost("image-a", 0.0071);
    expect(tables.imagePrices.has("image-a")).toBe(false);
    expect(onDisabled).toHaveBeenCalledWith("image-a", 7_100n, 7_000n);
  });
});

describe("createChatProbe", () => {
  const probeWith = (status: number, body: unknown) => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
    return {
      probe: createChatProbe({
        providerApiKey: "key",
        fetch: fetchMock,
        timeoutMs: 1000,
      }),
      fetchMock,
    };
  };
  // chat-a: $0.10 and $0.50 a million tokens; 20 prompt tokens and 16 output tokens cost 10 micros.
  const usage = (outputTokens: number, cost: number) => ({
    usage: { prompt_tokens: 20, completion_tokens: outputTokens, cost },
  });

  it("passes a 200 within 16 output tokens and the listed prices, sent as the model is sold", async () => {
    const { probe, fetchMock } = probeWith(200, usage(16, 0.00001));
    expect(await probe(CHAT)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${CHAT.baseUrl}/chat/completions`);
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: CHAT.providerModelId,
      max_tokens: 16,
      reasoning: { enabled: false },
      provider: { max_price: { prompt: 0.1, completion: 0.5 } },
    });
  });

  it("fails a refusal, an answer past the cap or a cost past the listed prices", async () => {
    expect(await probeWith(400, { error: { message: "no" } }).probe(CHAT)).toBe(false);
    expect(await probeWith(200, usage(141, 0.00001)).probe(CHAT)).toBe(false);
    expect(await probeWith(200, usage(16, 0.000011)).probe(CHAT)).toBe(false);
    expect(await probeWith(200, { choices: [] }).probe(CHAT)).toBe(false);
  });
});

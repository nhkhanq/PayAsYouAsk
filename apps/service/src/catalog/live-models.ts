import { priceFromCost } from "@payasyouask/core";
import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import { chatCostAtCapUsdMicros, withUseVariants, type ChatModel } from "#src/chat/chat-models.ts";
import type { ImageGenerator } from "#src/media/image-generator.ts";
import type { ImageModel } from "#src/media/image-models.ts";
import {
  chatCatalog,
  imageCandidates,
  imageModelFromEndpoints,
  parseModelList,
  type CatalogRules,
} from "#src/catalog/model-catalog.ts";
import type { ImageRoute } from "#src/media/openrouter-image-generator.ts";
import type { QuoteEntry } from "#src/pricing/quote.ts";

/**
 * The tables every part of the service reads a model from. The updater changes them in place, so a
 * model added or repriced is quoted, charged and served everywhere at once. A route is never taken
 * away: a use already paid for a model that leaves the list can still be answered.
 */
export type LiveTables = {
  readonly chatPrices: Map<string, QuoteEntry>;
  readonly imagePrices: Map<string, QuoteEntry>;
  /** Chat and image prices together, for the quote list. */
  readonly allPrices: Map<string, QuoteEntry>;
  readonly chatRoutes: Map<string, ChatRoute>;
  readonly imageRoutes: Map<string, ImageRoute>;
  readonly imageGenerators: Map<string, ImageGenerator>;
};

export function createLiveTables(): LiveTables {
  return {
    chatPrices: new Map(),
    imagePrices: new Map(),
    allPrices: new Map(),
    chatRoutes: new Map(),
    imageRoutes: new Map(),
    imageGenerators: new Map(),
  };
}

export type CatalogChange = {
  readonly added: readonly string[];
  readonly repriced: readonly string[];
  readonly removed: readonly string[];
};

export type ModelCatalogUpdater = {
  /** Reads OpenRouter's lists and applies them; a list that cannot be read changes nothing. */
  readonly refresh: () => Promise<void>;
  /** Takes a model off sale when one use billed more than its price was set from. */
  readonly recordChatCost: (name: string, costUsd: number) => void;
  readonly recordImageCost: (name: string, costUsd: number) => void;
};

const usdToMicros = (costUsd: number): bigint => BigInt(Math.ceil(costUsd * 1e6 - 1e-9));

export function createModelCatalogUpdater(options: {
  readonly tables: LiveTables;
  /** OpenRouter's API root. Its lists are public: no key is sent. */
  readonly baseUrl: string;
  readonly providerApiKey: string;
  readonly markupPercent: number;
  readonly curatedChat: readonly ChatModel[];
  readonly curatedImages: readonly ImageModel[];
  readonly blocked: ReadonlySet<string>;
  /** Sold on the image path but from no image list, such as videos: never taken off sale here. */
  readonly keptImageNames?: ReadonlySet<string>;
  readonly chatRouteFor: (model: ChatModel, onCost: (costUsd: number) => void) => ChatRoute;
  readonly imageGenerator: ImageGenerator;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly onChange: (kind: "chat" | "image", change: CatalogChange) => void;
  readonly onDisabled: (name: string, billedUsdMicros: bigint, costUsdMicros: bigint) => void;
  readonly onError: (message: string, error: unknown) => void;
  /**
   * One tiny paid request to a chat model before it is first offered: a model that refuses its
   * fields or bills past its price is never sold. Curated models are not probed.
   */
  readonly probeChat: (model: ChatModel) => Promise<boolean>;
  readonly onProbeFailed: (name: string) => void;
}): ModelCatalogUpdater {
  const { tables, markupPercent } = options;
  const chatModels = new Map<string, ChatModel>();
  const imageModels = new Map<string, ImageModel>();
  const disabled = new Set<string>();
  const curatedNames = new Set(options.curatedChat.map((model) => model.name));
  const probed = new Map<string, boolean>();

  const hasPassedProbe = async (model: ChatModel): Promise<boolean> => {
    if (curatedNames.has(model.name)) return true;
    const isKnownUsable = probed.get(model.providerModelId);
    if (isKnownUsable !== undefined) return isKnownUsable;
    const isUsable = await options.probeChat(model).catch(() => false);
    probed.set(model.providerModelId, isUsable);
    if (!isUsable) options.onProbeFailed(model.name);
    return isUsable;
  };

  const disable = (name: string, billed: bigint, cost: bigint): void => {
    if (disabled.has(name)) return;
    disabled.add(name);
    tables.chatPrices.delete(name);
    tables.imagePrices.delete(name);
    tables.allPrices.delete(name);
    options.onDisabled(name, billed, cost);
  };

  const recordChatCost = (name: string, costUsd: number): void => {
    const model = chatModels.get(name);
    if (model === undefined) return;
    const billed = usdToMicros(costUsd);
    const cost = chatCostAtCapUsdMicros(model);
    if (billed > cost) disable(name, billed, cost);
  };

  const recordImageCost = (name: string, costUsd: number): void => {
    const model = imageModels.get(name);
    if (model === undefined) return;
    const billed = usdToMicros(costUsd);
    if (billed > model.costUsdMicros) disable(name, billed, model.costUsdMicros);
  };

  const applyChat = (models: readonly ChatModel[]): CatalogChange => {
    const next = new Map(
      models.filter((model) => !disabled.has(model.name)).map((model) => [model.name, model]),
    );
    const added: string[] = [];
    const repriced: string[] = [];
    const removed = [...tables.chatPrices.keys()].filter((name) => !next.has(name));
    for (const name of removed) {
      tables.chatPrices.delete(name);
      tables.allPrices.delete(name);
    }
    for (const [name, model] of next) {
      const entry: QuoteEntry = {
        priceUsdMicros: priceFromCost({
          costUsdMicros: chatCostAtCapUsdMicros(model),
          markupPercent,
        }),
        outputCapTokens: model.outputCapTokens,
      };
      const old = tables.chatPrices.get(name);
      if (old === undefined) added.push(name);
      else if (old.priceUsdMicros !== entry.priceUsdMicros) repriced.push(name);
      // The route carries the price cap sent with each request, so a new price needs a new route.
      if (old?.priceUsdMicros !== entry.priceUsdMicros || !tables.chatRoutes.has(name)) {
        tables.chatRoutes.set(
          name,
          options.chatRouteFor(model, (costUsd) => {
            recordChatCost(name, costUsd);
          }),
        );
      }
      chatModels.set(name, model);
      tables.chatPrices.set(name, entry);
      tables.allPrices.set(name, entry);
    }
    return { added, repriced, removed };
  };

  const applyImages = (models: readonly ImageModel[]): CatalogChange => {
    const next = new Map(
      models
        .filter((model) => !disabled.has(model.name) && !tables.chatPrices.has(model.name))
        .map((model) => [model.name, model]),
    );
    const added: string[] = [];
    const repriced: string[] = [];
    const removed = [...tables.imagePrices.keys()].filter(
      (name) => !next.has(name) && options.keptImageNames?.has(name) !== true,
    );
    for (const name of removed) {
      tables.imagePrices.delete(name);
      tables.allPrices.delete(name);
    }
    for (const [name, model] of next) {
      const entry: QuoteEntry = {
        priceUsdMicros: priceFromCost({ costUsdMicros: model.costUsdMicros, markupPercent }),
        outputCapTokens: 0,
      };
      const old = tables.imagePrices.get(name);
      if (old === undefined) added.push(name);
      else if (old.priceUsdMicros !== entry.priceUsdMicros) repriced.push(name);
      imageModels.set(name, model);
      tables.imageRoutes.set(name, { model, providerApiKey: options.providerApiKey });
      tables.imageGenerators.set(name, options.imageGenerator);
      tables.imagePrices.set(name, entry);
      tables.allPrices.set(name, entry);
    }
    return { added, repriced, removed };
  };

  const getJson = async (path: string): Promise<unknown> => {
    const response = await options.fetch(`${options.baseUrl}${path}`, {
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) throw new Error(`HTTP ${String(response.status)} for ${path}`);
    return response.json();
  };

  const refreshChat = async (rules: CatalogRules): Promise<void> => {
    const listed = parseModelList(await getJson("/models"));
    const models = chatCatalog(listed, options.curatedChat, rules);
    // An empty or broken list is not a reason to take every model off sale.
    if (models.length === 0) throw new Error("the chat model list gave no model");
    const usable: ChatModel[] = [];
    for (const model of models) {
      if (!disabled.has(model.name) && (await hasPassedProbe(model))) usable.push(model);
    }
    // Probed once per model; its document and app variants are the same model with larger caps.
    options.onChange("chat", applyChat(withUseVariants(usable)));
  };

  const refreshImages = async (rules: CatalogRules): Promise<void> => {
    const listed = parseModelList(await getJson("/models?output_modalities=image"));
    const curatedById = new Map(
      options.curatedImages.map((model) => [model.providerModelId, model]),
    );
    const taken = new Set(tables.chatPrices.keys());
    const models: ImageModel[] = [];
    for (const id of imageCandidates(listed, options.curatedImages, rules)) {
      // One endpoints list that cannot be read stops the whole update, so nothing is removed for it.
      const body = await getJson(`/images/models/${id}/endpoints`);
      const model = imageModelFromEndpoints(id, body, curatedById.get(id), taken);
      if (model === undefined || rules.blocked.has(model.name)) continue;
      models.push(model);
      taken.add(model.name);
    }
    if (models.length === 0) throw new Error("the image model lists gave no model");
    options.onChange("image", applyImages(models));
  };

  let running: Promise<void> | undefined;
  const refresh = (): Promise<void> => {
    running ??= (async () => {
      const rules: CatalogRules = { nowMs: options.now(), blocked: options.blocked };
      await refreshChat(rules).catch((error: unknown) => {
        options.onError("chat model list not updated", error);
      });
      await refreshImages(rules).catch((error: unknown) => {
        options.onError("image model list not updated", error);
      });
    })().finally(() => {
      running = undefined;
    });
    return running;
  };

  applyChat(
    withUseVariants(options.curatedChat.filter((model) => !options.blocked.has(model.name))),
  );
  applyImages(options.curatedImages.filter((model) => !options.blocked.has(model.name)));
  return { refresh, recordChatCost, recordImageCost };
}

const PROBE_CAP_TOKENS = 16;

/**
 * Sends one short request as the model would be sold, capped at 16 tokens, and passes it when the
 * answer is a 200 with at most that many output tokens and a billed cost within the listed prices.
 */
export function createChatProbe(options: {
  readonly providerApiKey: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs: number;
}): (model: ChatModel) => Promise<boolean> {
  return async (model) => {
    const response = await options.fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: {
        authorization: `Bearer ${options.providerApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...model.extraBody,
        model: model.providerModelId,
        messages: [{ role: "user", content: "Reply with one word: hello." }],
        [model.maxTokensField]: PROBE_CAP_TOKENS,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body: unknown = await response.json();
    const usage =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).usage
        : undefined;
    if (typeof usage !== "object" || usage === null) return false;
    const {
      prompt_tokens: promptTokens,
      completion_tokens: outputTokens,
      cost,
    } = usage as Record<string, unknown>;
    if (typeof promptTokens !== "number" || typeof outputTokens !== "number") return false;
    if (typeof cost !== "number" || outputTokens > PROBE_CAP_TOKENS) return false;
    const bound =
      (BigInt(promptTokens) * model.inputUsdMicrosPerMillionTokens +
        BigInt(PROBE_CAP_TOKENS) * model.outputUsdMicrosPerMillionTokens +
        999_999n) /
      1_000_000n;
    return usdToMicros(cost) <= bound;
  };
}

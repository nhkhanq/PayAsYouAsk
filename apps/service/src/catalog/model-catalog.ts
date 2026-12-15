import {
  chatCostAtCapUsdMicros,
  openRouterChatModel,
  type ChatModel,
  type ReasoningSetting,
} from "#src/chat/chat-models.ts";
import { openRouterImage, type ImageModel } from "#src/media/image-models.ts";

// What OpenRouter's public lists say about a model, read leniently: an entry that does not parse is
// left out, never guessed. GET /api/v1/models and GET /api/v1/images/models/<id>/endpoints as they
// answered on 2026-12-13.
export type ListedModel = {
  readonly id: string;
  readonly createdSec: number;
  readonly pricing: Readonly<Record<string, string>>;
  readonly inputModalities: readonly string[];
  readonly outputModalities: readonly string[];
  readonly parameters: readonly string[];
};

export type CatalogRules = {
  readonly nowMs: number;
  /** Model names or OpenRouter ids never offered. */
  readonly blocked: ReadonlySet<string>;
};

/** Makers whose newest models are offered without being listed by hand. */
export const CHAT_MAKERS: ReadonlySet<string> = new Set([
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "meta-llama",
  "mistralai",
  "qwen",
  "moonshotai",
  "z-ai",
  "minimax",
  "cohere",
]);

export const IMAGE_MAKERS: ReadonlySet<string> = new Set([
  "black-forest-labs",
  "bytedance-seed",
  "recraft",
  "qwen",
  "meta",
  "krea",
  "x-ai",
  "google",
  "openai",
]);

/**
 * Never offered. Grok 4.7 reasoned 141 tokens at a cap of 16, past the cap its price is set from,
 * so xAI's chat models are not discovered either; Qwen 3.8 Flash billed 4% over its listed price.
 */
export const DEFAULT_BLOCKED: readonly string[] = ["x-ai/grok-4.7", "qwen/qwen3.8-flash"];

export const CHAT_MODELS_PER_MAKER = 3;
export const IMAGE_MODELS_PER_MAKER = 2;
const MAX_AGE_MS = 365 * 24 * 3600 * 1000;
/** A use dearer than this at its caps is not offered: 10 US cents. */
export const MAX_CHAT_COST_AT_CAP_USD_MICROS = 100_000n;
/** 8 US cents an image. */
export const MAX_IMAGE_COST_USD_MICROS = 80_000n;
// Ids whose use is not one prompt and one answer, or whose price has extra parts.
const EXCLUDED_ID =
  /(guard|cyber|legal|customtools|deep-research|search|sonar|audio|realtime|tts|embed|moderation|-exp\b|vision-exp)/;
const MODEL_ID = /^([a-z0-9-]+)\/([A-Za-z0-9._-]{1,60})$/;
// A dated snapshot (`-0813`) or a coding variant duplicates a model already offered.
const SNAPSHOT_ID = /(-\d{4}$|code|codex)/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** Reads the `data` list of GET /api/v1/models; malformed entries are skipped. */
export function parseModelList(body: unknown): readonly ListedModel[] {
  if (!isRecord(body) || !Array.isArray(body.data)) return [];
  return body.data.flatMap((entry): ListedModel[] => {
    if (!isRecord(entry) || typeof entry.id !== "string" || !isRecord(entry.pricing)) return [];
    const pricing: Record<string, string> = {};
    for (const [key, value] of Object.entries(entry.pricing)) {
      if (typeof value === "string") pricing[key] = value;
    }
    const architecture = isRecord(entry.architecture) ? entry.architecture : {};
    return [
      {
        id: entry.id,
        createdSec: typeof entry.created === "number" ? entry.created : 0,
        pricing,
        inputModalities: stringsOf(architecture.input_modalities),
        outputModalities: stringsOf(architecture.output_modalities),
        parameters: stringsOf(entry.supported_parameters),
      },
    ];
  });
}

/**
 * A decimal string in US dollars, times 10^scale, rounded up: "0.0000001" at scale 12 (dollars a
 * token to micro-dollars a million tokens) is 100000n. Anything else, an exponent included, is
 * `undefined`.
 */
export function scaledUsd(value: string, scale: number): bigint | undefined {
  const match = /^(\d{1,12})(?:\.(\d{1,30}))?$/.exec(value);
  if (match === null) return undefined;
  const [, whole = "0", fraction = ""] = match;
  const kept = BigInt(whole + fraction.slice(0, scale).padEnd(scale, "0"));
  return /[1-9]/.test(fraction.slice(scale)) ? kept + 1n : kept;
}

function makerOf(id: string): string | undefined {
  return MODEL_ID.exec(id)?.[1];
}

function isRecent(model: ListedModel, nowMs: number): boolean {
  return model.createdSec * 1000 >= nowMs - MAX_AGE_MS;
}

const isBlocked = (rules: CatalogRules, name: string, id: string): boolean =>
  rules.blocked.has(name) || rules.blocked.has(id);

/** The newest few of each maker, newest first. */
function newestPerMaker(models: readonly ListedModel[], perMaker: number): ListedModel[] {
  const counts = new Map<string, number>();
  return [...models]
    .sort((a, b) => b.createdSec - a.createdSec)
    .filter((model) => {
      const maker = makerOf(model.id) ?? "";
      const count = counts.get(maker) ?? 0;
      if (count >= perMaker) return false;
      counts.set(maker, count + 1);
      return true;
    });
}

/** The id without its maker, the name shown; a name already taken is another of the same family. */
function nameFor(id: string): string {
  return MODEL_ID.exec(id)?.[2] ?? id;
}

function chatPrices(model: ListedModel): { input: bigint; output: bigint } | undefined {
  const { prompt, completion, request, internal_reasoning: reasoning } = model.pricing;
  if (prompt === undefined || completion === undefined) return undefined;
  const input = scaledUsd(prompt, 12);
  const output = scaledUsd(completion, 12);
  if (input === undefined || output === undefined || input <= 0n || output <= 0n) return undefined;
  // A fee per request is not in the formula. Reasoning tokens count against the output cap, so a
  // reasoning price up to the output price is covered. `web_search` is billed only when asked for.
  if (request !== undefined && scaledUsd(request, 12) !== 0n) return undefined;
  if (reasoning !== undefined) {
    const reasoningPrice = scaledUsd(reasoning, 12);
    if (reasoningPrice === undefined || reasoningPrice > output) return undefined;
  }
  return { input, output };
}

function isPlainChat(model: ListedModel): boolean {
  return (
    model.outputModalities.length === 1 &&
    model.outputModalities[0] === "text" &&
    model.inputModalities.includes("text")
  );
}

/**
 * The chat models to offer: each curated model still listed, at its listed price, then the newest
 * few of each known maker. A discovered model reasons at minimal effort when it takes the
 * `reasoning` field, since some refuse to turn it off.
 */
export function chatCatalog(
  listed: readonly ListedModel[],
  curated: readonly ChatModel[],
  rules: CatalogRules,
): readonly ChatModel[] {
  const byId = new Map(listed.map((model) => [model.id, model]));
  const offered: ChatModel[] = [];
  const taken = new Set<string>();
  const add = (model: ChatModel): void => {
    if (chatCostAtCapUsdMicros(model) > MAX_CHAT_COST_AT_CAP_USD_MICROS) return;
    offered.push(model);
    taken.add(model.name);
  };
  for (const model of curated) {
    const entry = byId.get(model.providerModelId);
    const prices = entry === undefined ? undefined : chatPrices(entry);
    if (prices === undefined || isBlocked(rules, model.name, model.providerModelId)) continue;
    add(
      openRouterChatModel(
        model.name,
        model.providerModelId,
        prices.input,
        prices.output,
        model.reasoning,
      ),
    );
  }
  const curatedIds = new Set(curated.map((model) => model.providerModelId));
  const candidates = listed.filter((model) => {
    const maker = makerOf(model.id);
    return (
      maker !== undefined &&
      CHAT_MAKERS.has(maker) &&
      !curatedIds.has(model.id) &&
      !EXCLUDED_ID.test(model.id) &&
      !SNAPSHOT_ID.test(model.id) &&
      isPlainChat(model) &&
      isRecent(model, rules.nowMs) &&
      chatPrices(model) !== undefined
    );
  });
  for (const model of newestPerMaker(candidates, CHAT_MODELS_PER_MAKER)) {
    const prices = chatPrices(model);
    const name = nameFor(model.id);
    if (prices === undefined || taken.has(name) || isBlocked(rules, name, model.id)) continue;
    const reasoning: ReasoningSetting | undefined = model.parameters.includes("reasoning")
      ? { effort: "minimal" }
      : undefined;
    add(openRouterChatModel(name, model.id, prices.input, prices.output, reasoning));
  }
  return offered;
}

/** Image models worth asking for endpoints: known makers, newest few each, plus the curated ones. */
export function imageCandidates(
  listed: readonly ListedModel[],
  curated: readonly ImageModel[],
  rules: CatalogRules,
): readonly string[] {
  const curatedIds = new Set(curated.map((model) => model.providerModelId));
  const fresh = listed.filter((model) => {
    const maker = makerOf(model.id);
    return (
      maker !== undefined &&
      IMAGE_MAKERS.has(maker) &&
      !curatedIds.has(model.id) &&
      !EXCLUDED_ID.test(model.id) &&
      model.outputModalities.includes("image") &&
      isRecent(model, rules.nowMs) &&
      !rules.blocked.has(model.id)
    );
  });
  return [...curatedIds, ...newestPerMaker(fresh, IMAGE_MODELS_PER_MAKER).map((model) => model.id)];
}

type EndpointPrice = { readonly unit: string; readonly costUsd: number; readonly variant: string };
type Endpoint = {
  readonly parameters: Readonly<Record<string, readonly string[]>>;
  readonly outputPrices: readonly EndpointPrice[];
};

function parseEndpoints(body: unknown): readonly Endpoint[] {
  if (!isRecord(body) || !Array.isArray(body.endpoints)) return [];
  return body.endpoints.flatMap((entry): Endpoint[] => {
    if (!isRecord(entry) || !Array.isArray(entry.pricing)) return [];
    const parameters: Record<string, readonly string[]> = {};
    if (isRecord(entry.supported_parameters)) {
      for (const [key, value] of Object.entries(entry.supported_parameters)) {
        parameters[key] = isRecord(value) ? stringsOf(value.values) : [];
      }
    }
    const outputPrices = entry.pricing.flatMap((price): EndpointPrice[] => {
      if (!isRecord(price) || price.billable !== "output_image") return [];
      if (typeof price.unit !== "string" || typeof price.cost_usd !== "number") return [];
      const variant = typeof price.variant === "string" ? price.variant.toLowerCase() : "";
      return [{ unit: price.unit, costUsd: price.cost_usd, variant }];
    });
    return [{ parameters, outputPrices }];
  });
}

type ImageFields = Pick<ImageModel, "resolution" | "quality" | "outputFormat">;

/** The fields a discovered model is asked with: 1K, its cheapest quality, JPEG where it offers it. */
function fieldsFor(endpoint: Endpoint): ImageFields {
  const { resolution = [], quality = [], output_format: formats = [] } = endpoint.parameters;
  return {
    resolution: resolution.includes("1K") ? "1K" : undefined,
    quality: quality.includes("low") ? "low" : undefined,
    outputFormat: formats.includes("jpeg") ? "jpeg" : undefined,
  };
}

// The price of the variant those fields ask for: `<quality>_1k`, `1k` or `<quality>`, falling back
// to the unnamed price only when no variant of that dimension is listed.
function variantCost(endpoint: Endpoint, fields: ImageFields): bigint | undefined {
  const prices = endpoint.outputPrices;
  if (prices.length === 0 || prices.some((price) => price.unit !== "image")) return undefined;
  const { resolution, quality } = fields;
  const size = resolution?.toLowerCase();
  const wanted =
    quality !== undefined && size !== undefined ? `${quality}_${size}` : (size ?? quality ?? "");
  const exact = prices.find((price) => price.variant === wanted);
  const hasQualityVariants = prices.some((price) =>
    /^(low|medium|high|auto)(_\d|$)/.test(price.variant),
  );
  const unnamed = prices.find((price) => price.variant === "");
  const chosen = exact ?? (hasQualityVariants && quality === undefined ? undefined : unnamed);
  if (chosen === undefined) return undefined;
  return scaledUsd(String(chosen.costUsd), 6);
}

/**
 * An image model from its endpoints list: the dearest endpoint's price for the variant asked, so a
 * route to any of them is covered. A model billed per token or per megapixel is `undefined`.
 */
export function imageModelFromEndpoints(
  id: string,
  body: unknown,
  curated: ImageModel | undefined,
  taken: ReadonlySet<string>,
): ImageModel | undefined {
  const endpoints = parseEndpoints(body);
  const [first] = endpoints;
  if (first === undefined) return undefined;
  const fields: ImageFields = curated ?? fieldsFor(first);
  let cost = 0n;
  for (const endpoint of endpoints) {
    const endpointCost = variantCost(endpoint, fields);
    if (endpointCost === undefined || endpointCost <= 0n) return undefined;
    if (endpointCost > cost) cost = endpointCost;
  }
  if (cost > MAX_IMAGE_COST_USD_MICROS) return undefined;
  const name = curated?.name ?? nameFor(id);
  if (curated === undefined && taken.has(name)) return undefined;
  return openRouterImage(name, id, cost, fields);
}

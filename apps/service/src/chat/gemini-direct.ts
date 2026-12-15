import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import type { ChatModel } from "#src/chat/chat-models.ts";
import { ChatProviderError, type ChatProvider } from "#src/chat/chat-provider.ts";

// Gemini models are answered by Google's own API with the operator's keys, which costs what
// OpenRouter lists without its fee on credit purchases. OpenRouter stays as the fallback.

/** Google's OpenAI-compatible endpoint; answered with `Authorization: Bearer <key>` on 2026-12-14. */
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/**
 * How long a key is left out for one model after Google could not answer: its quota spent (429),
 * overloaded (503) or silent past the first-delta timeout.
 */
export const GEMINI_PAUSE_MS = 5 * 60_000;

/**
 * Shorter than OpenRouter's, so a use moves on quickly: Flash answered its first byte in 1 to 6 s,
 * but its free tier once took 36 s (2026-12-14).
 */
export const GEMINI_FIRST_DELTA_TIMEOUT_MS = 10_000;

// Only Gemini: Gemma on Google's endpoint wrote its thinking into the answer (2026-12-14).
const GEMINI_ID = /^google\/(gemini-[a-z0-9.-]{1,60})$/;

// `reasoning_effort` as Google's endpoint took it on 2026-12-14, where OpenRouter's setting does not
// map: 3.8 Flash refuses `minimal`; the lite models refuse `none` and do not think without the field.
const REASONING_EFFORT: ReadonlyMap<string, string | undefined> = new Map([
  ["gemini-3.8-flash", "low"],
  ["gemini-3.5-flash-lite", undefined],
  ["gemini-3.1-flash-lite", undefined],
]);

function reasoningEffortFor(geminiId: string, model: ChatModel): string | undefined {
  if (REASONING_EFFORT.has(geminiId)) return REASONING_EFFORT.get(geminiId);
  if (model.reasoning === undefined) return undefined;
  // Thinking counts against `max_tokens`, so it is kept as low as each model allows.
  return "enabled" in model.reasoning ? "none" : "low";
}

/**
 * The same model, sold under the same name at the same prices, answered by Google directly; or
 * `undefined` when it is not a Gemini model. Its usage is asked for on every stream, since Google
 * reports token counts and not a cost.
 */
export function geminiDirectModel(model: ChatModel): ChatModel | undefined {
  const geminiId = GEMINI_ID.exec(model.providerModelId)?.[1];
  if (geminiId === undefined) return undefined;
  const effort = reasoningEffortFor(geminiId, model);
  return {
    ...model,
    providerName: "google",
    providerModelId: geminiId,
    baseUrl: GEMINI_BASE_URL,
    maxTokensField: "max_tokens",
    extraBody: {
      stream_options: { include_usage: true },
      ...(effort === undefined ? {} : { reasoning_effort: effort }),
    },
  };
}

export type PauseBook = {
  readonly isPaused: (name: string) => boolean;
  readonly pause: (name: string) => void;
};

export function createPauseBook(options: {
  readonly now: () => number;
  readonly pauseMs: number;
}): PauseBook {
  const pausedUntil = new Map<string, number>();
  return {
    isPaused(name) {
      const untilMs = pausedUntil.get(name);
      if (untilMs === undefined) return false;
      if (options.now() < untilMs) return true;
      pausedUntil.delete(name);
      return false;
    },
    pause(name) {
      pausedUntil.set(name, options.now() + options.pauseMs);
    },
  };
}

/** One way to answer: a provider, the id it knows the model by, and a name to pause it under. */
export type ChatLeg = {
  readonly provider: ChatProvider;
  readonly providerModelId: string;
  /** Shown in logs, never a key. */
  readonly label: string;
  /** Set for a leg that is paused when it cannot answer, unique per key and model. */
  readonly pauseName?: string | undefined;
};

// Quota spent, overloaded, a network error or a timeout; a refusal (400, 401, 404) is not paused,
// since it says nothing about the next use.
const isUnavailable = (error: unknown): boolean =>
  error instanceof ChatProviderError && error.code === "PROVIDER_UNAVAILABLE";

/**
 * Asks each leg in order and answers from the first that writes. A leg that fails before writing
 * hands over to the next, so a use is never answered twice; one that fails after writing ends the
 * answer, as any provider would. A leg that was unavailable is skipped until its pause ends, unless
 * every leg is paused.
 */
export function createFailoverChatProvider(options: {
  readonly legs: readonly ChatLeg[];
  readonly pauses: PauseBook;
  readonly onLegFailed?: ((leg: ChatLeg, error: unknown) => void) | undefined;
}): ChatProvider {
  const { legs, pauses } = options;
  return async function* failover(request, signal) {
    const open = legs.filter(
      (leg) => leg.pauseName === undefined || !pauses.isPaused(leg.pauseName),
    );
    let lastError: unknown = new ChatProviderError("PROVIDER_UNAVAILABLE");
    for (const leg of open.length > 0 ? open : legs) {
      let hasWritten = false;
      try {
        for await (const chunk of leg.provider(
          { ...request, providerModelId: leg.providerModelId },
          signal,
        )) {
          hasWritten = true;
          yield chunk;
        }
        return;
      } catch (error) {
        if (hasWritten || signal.aborted) throw error;
        if (leg.pauseName !== undefined && isUnavailable(error)) pauses.pause(leg.pauseName);
        options.onLegFailed?.(leg, error);
        lastError = error;
      }
    }
    throw lastError;
  };
}

/**
 * The route for a Gemini model when there are Google keys: each key in order, then `fallback`
 * (OpenRouter) when there is one. `undefined` for any other model, or without a key.
 */
export function geminiRouteFor(options: {
  readonly model: ChatModel;
  readonly fallback: ChatRoute | undefined;
  readonly keys: readonly string[];
  readonly pauses: PauseBook;
  readonly createProvider: (model: ChatModel, providerApiKey: string) => ChatProvider;
  readonly onLegFailed?: ((leg: ChatLeg, error: unknown) => void) | undefined;
}): ChatRoute | undefined {
  const direct = geminiDirectModel(options.model);
  if (direct === undefined || options.keys.length === 0) return undefined;
  const legs: ChatLeg[] = options.keys.map((key, index) => ({
    provider: options.createProvider(direct, key),
    providerModelId: direct.providerModelId,
    label: `google key ${String(index + 1)}`,
    pauseName: `${String(index)}:${direct.providerModelId}`,
  }));
  if (options.fallback !== undefined) {
    legs.push({
      provider: options.fallback.provider,
      providerModelId: options.fallback.providerModelId,
      label: "openrouter",
    });
  }
  return {
    provider: createFailoverChatProvider({
      legs,
      pauses: options.pauses,
      onLegFailed: options.onLegFailed,
    }),
    providerModelId: direct.providerModelId,
    simulated: false,
  };
}

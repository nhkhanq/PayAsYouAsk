import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import type { ChatModel } from "#src/chat/chat-models.ts";
import { ChatProviderError, type ChatProvider } from "#src/chat/chat-provider.ts";

// Google's own API costs what OpenRouter lists, without its credit purchase fee.

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/** After a spent quota (429), an overload (503) or a timeout. */
export const GEMINI_PAUSE_MS = 5 * 60_000;

/** Flash's first byte took 1 to 6 s, once 36 s on the free tier (2026-12-14). */
export const GEMINI_FIRST_DELTA_TIMEOUT_MS = 10_000;

// Only Gemini: Gemma on Google's endpoint wrote its thinking into the answer (2026-12-14).
const GEMINI_ID = /^google\/(gemini-[a-z0-9.-]{1,60})$/;

// 3.8 Flash refuses `minimal`; the lite models refuse `none` (Google's endpoint, 2026-12-14).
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

/** `undefined` when not a Gemini model. Usage is asked for, since Google reports no cost. */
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

export type ChatLeg = {
  readonly provider: ChatProvider;
  readonly providerModelId: string;
  readonly label: string;
  /** Unique per key and model; without it the leg is never paused. */
  readonly pauseName?: string | undefined;
};

// A refusal (400, 401, 404) is not paused: it says nothing about the next use.
const isUnavailable = (error: unknown): boolean =>
  error instanceof ChatProviderError && error.code === "PROVIDER_UNAVAILABLE";

/**
 * The next leg is asked only while nothing was written, so a use is never answered twice. Paused
 * legs are skipped, unless every leg is paused.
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

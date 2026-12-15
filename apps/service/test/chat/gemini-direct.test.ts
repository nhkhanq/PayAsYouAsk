import { describe, expect, it } from "vitest";
import type { ChatRoute } from "#src/chat/chat-gateway.ts";
import { openRouterChatModel, type ChatModel } from "#src/chat/chat-models.ts";
import {
  ChatProviderError,
  type ChatChunk,
  type ChatProvider,
  type ChatProviderRequest,
} from "#src/chat/chat-provider.ts";
import {
  createFailoverChatProvider,
  createPauseBook,
  GEMINI_BASE_URL,
  GEMINI_PAUSE_MS,
  geminiDirectModel,
  geminiRouteFor,
  type ChatLeg,
} from "#src/chat/gemini-direct.ts";

const REQUEST: ChatProviderRequest = {
  providerModelId: "ignored",
  prompt: "a prompt",
  maxOutputTokens: 64,
};

async function collect(iterable: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const chunks: ChatChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

async function errorOf(iterable: AsyncIterable<ChatChunk>): Promise<unknown> {
  try {
    await collect(iterable);
  } catch (error) {
    return error;
  }
  throw new Error("expected an error");
}

type Call = { readonly label: string; readonly providerModelId: string };

/** A leg that answers `text`, or fails with `error` before or after its first delta. */
function leg(
  calls: Call[],
  label: string,
  behaviour: { readonly error?: ChatProviderError; readonly afterDelta?: boolean } = {},
  pauseName?: string,
): ChatLeg {
  const provider: ChatProvider = async function* (request) {
    calls.push({ label, providerModelId: request.providerModelId });
    await Promise.resolve();
    if (behaviour.error !== undefined && behaviour.afterDelta !== true) throw behaviour.error;
    yield { delta: `from ${label}` };
    if (behaviour.error !== undefined) throw behaviour.error;
    yield { finishReason: "stop" };
  };
  return { provider, providerModelId: `${label}-model`, label, pauseName };
}

const quota = (): ChatProviderError =>
  new ChatProviderError("PROVIDER_UNAVAILABLE", { httpStatus: 429 });

function clock(startMs = 0) {
  let nowMs = startMs;
  return {
    now: () => nowMs,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("geminiDirectModel", () => {
  it("sends a Gemini model on OpenRouter to Google under its own id, at the same prices", () => {
    const model = openRouterChatModel(
      "gemini-3.8-flash",
      "google/gemini-3.8-flash",
      825_000n,
      4_125_000n,
      { effort: "minimal" },
    );
    const direct = geminiDirectModel(model);
    expect(direct).toMatchObject({
      name: "gemini-3.8-flash",
      providerName: "google",
      providerModelId: "gemini-3.8-flash",
      baseUrl: GEMINI_BASE_URL,
      maxTokensField: "max_tokens",
      outputCapTokens: model.outputCapTokens,
      inputUsdMicrosPerMillionTokens: 825_000n,
      outputUsdMicrosPerMillionTokens: 4_125_000n,
    });
    // OpenRouter's `provider` and `reasoning` fields mean nothing to Google, which refuses `minimal`
    // for this model.
    expect(direct?.extraBody).toEqual({
      stream_options: { include_usage: true },
      reasoning_effort: "low",
    });
  });

  it("keeps a variant's own name and cap", () => {
    const model: ChatModel = {
      ...openRouterChatModel("gemini-3.8-flash:doc", "google/gemini-3.8-flash", 1n, 1n, undefined),
      outputCapTokens: 4096,
    };
    expect(geminiDirectModel(model)).toMatchObject({
      name: "gemini-3.8-flash:doc",
      outputCapTokens: 4096,
    });
  });

  it("turns thinking off with none, or asks low for a model that must think", () => {
    const off = openRouterChatModel("gemini-4-neon", "google/gemini-4-neon", 1n, 1n, {
      enabled: false,
    });
    const minimal = openRouterChatModel("gemini-4-argon", "google/gemini-4-argon", 1n, 1n, {
      effort: "minimal",
    });
    const unset = openRouterChatModel(
      "gemini-4-carbon",
      "google/gemini-4-carbon",
      1n,
      1n,
      undefined,
    );
    expect(geminiDirectModel(off)?.extraBody).toMatchObject({ reasoning_effort: "none" });
    expect(geminiDirectModel(minimal)?.extraBody).toMatchObject({ reasoning_effort: "low" });
    expect(geminiDirectModel(unset)?.extraBody).not.toHaveProperty("reasoning_effort");
  });

  it("leaves the field out for a lite model, which refuses none and does not think without it", () => {
    const lite = openRouterChatModel(
      "gemini-3.5-flash-lite",
      "google/gemini-3.5-flash-lite",
      1n,
      1n,
      { enabled: false },
    );
    expect(geminiDirectModel(lite)?.extraBody).toEqual({ stream_options: { include_usage: true } });
  });

  it("is undefined for every model that is not Gemini, Gemma included", () => {
    for (const id of ["anthropic/claude-haiku-5.5", "google/gemma-4-31b-it", "gemini-3.8-flash"]) {
      expect(geminiDirectModel(openRouterChatModel("x", id, 1n, 1n, undefined))).toBeUndefined();
    }
  });
});

describe("createFailoverChatProvider", () => {
  it("answers from the first leg and never asks the next", async () => {
    const calls: Call[] = [];
    const answer = createFailoverChatProvider({
      legs: [leg(calls, "google-1"), leg(calls, "openrouter")],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    expect(await collect(answer(REQUEST, new AbortController().signal))).toEqual([
      { delta: "from google-1" },
      { finishReason: "stop" },
    ]);
    expect(calls).toEqual([{ label: "google-1", providerModelId: "google-1-model" }]);
  });

  it("moves to the next key, then to OpenRouter, while nothing has been written", async () => {
    const calls: Call[] = [];
    const failed: string[] = [];
    const answer = createFailoverChatProvider({
      legs: [
        leg(calls, "google-1", { error: quota() }, "0:m"),
        leg(calls, "google-2", { error: new ChatProviderError("PROVIDER_REJECTED") }, "1:m"),
        leg(calls, "openrouter"),
      ],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
      onLegFailed: (failedLeg) => failed.push(failedLeg.label),
    });
    expect(await collect(answer(REQUEST, new AbortController().signal))).toEqual([
      { delta: "from openrouter" },
      { finishReason: "stop" },
    ]);
    expect(calls.map((call) => call.label)).toEqual(["google-1", "google-2", "openrouter"]);
    expect(failed).toEqual(["google-1", "google-2"]);
  });

  it("skips a key that ran out of quota until its pause ends", async () => {
    const calls: Call[] = [];
    const time = clock();
    let isOutOfQuota = true;
    const google1: ChatLeg = {
      ...leg(calls, "google-1"),
      pauseName: "0:m",
      provider: async function* (request, signal) {
        if (isOutOfQuota) {
          calls.push({ label: "google-1", providerModelId: request.providerModelId });
          throw quota();
        }
        yield* leg(calls, "google-1").provider(request, signal);
      },
    };
    const answer = createFailoverChatProvider({
      legs: [google1, leg(calls, "google-2", {}, "1:m")],
      pauses: createPauseBook({ now: time.now, pauseMs: GEMINI_PAUSE_MS }),
    });
    await collect(answer(REQUEST, new AbortController().signal));
    await collect(answer(REQUEST, new AbortController().signal));
    expect(calls.map((call) => call.label)).toEqual(["google-1", "google-2", "google-2"]);
    isOutOfQuota = false;
    time.advance(GEMINI_PAUSE_MS);
    await collect(answer(REQUEST, new AbortController().signal));
    expect(calls.map((call) => call.label).at(-1)).toBe("google-1");
  });

  it("pauses a key that is overloaded or too slow, as one out of quota", async () => {
    // Google's free tier answered 503, or nothing for 36 s, for gemini-3.8-flash on 2026-12-14.
    for (const error of [
      new ChatProviderError("PROVIDER_UNAVAILABLE", { httpStatus: 503 }),
      new ChatProviderError("PROVIDER_UNAVAILABLE"),
    ]) {
      const calls: Call[] = [];
      const answer = createFailoverChatProvider({
        legs: [leg(calls, "google-1", { error }, "0:m"), leg(calls, "openrouter")],
        pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
      });
      await collect(answer(REQUEST, new AbortController().signal));
      await collect(answer(REQUEST, new AbortController().signal));
      expect(calls.map((call) => call.label)).toEqual(["google-1", "openrouter", "openrouter"]);
    }
  });

  it("pauses a key only on a quota answer, not on a refusal", async () => {
    const calls: Call[] = [];
    const answer = createFailoverChatProvider({
      legs: [
        leg(calls, "google-1", { error: new ChatProviderError("PROVIDER_REJECTED") }, "0:m"),
        leg(calls, "openrouter"),
      ],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    await collect(answer(REQUEST, new AbortController().signal));
    await collect(answer(REQUEST, new AbortController().signal));
    expect(calls.map((call) => call.label)).toEqual([
      "google-1",
      "openrouter",
      "google-1",
      "openrouter",
    ]);
  });

  it("tries every leg again when all of them are paused", async () => {
    const calls: Call[] = [];
    const answer = createFailoverChatProvider({
      legs: [leg(calls, "google-1", { error: quota() }, "0:m")],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    await errorOf(answer(REQUEST, new AbortController().signal));
    await errorOf(answer(REQUEST, new AbortController().signal));
    expect(calls).toHaveLength(2);
  });

  it("throws the last leg's error when every leg fails before writing", async () => {
    const calls: Call[] = [];
    const last = new ChatProviderError("PROVIDER_UNAVAILABLE", { httpStatus: 503 });
    const answer = createFailoverChatProvider({
      legs: [
        leg(calls, "google-1", { error: quota() }, "0:m"),
        leg(calls, "openrouter", { error: last }),
      ],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    expect(await errorOf(answer(REQUEST, new AbortController().signal))).toBe(last);
  });

  it("never moves on once a leg has written, so a use is never answered twice", async () => {
    const calls: Call[] = [];
    const broken = new ChatProviderError("PROVIDER_UNAVAILABLE");
    const answer = createFailoverChatProvider({
      legs: [
        leg(calls, "google-1", { error: broken, afterDelta: true }, "0:m"),
        leg(calls, "openrouter"),
      ],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    const chunks: ChatChunk[] = [];
    let thrown: unknown;
    try {
      for await (const chunk of answer(REQUEST, new AbortController().signal)) chunks.push(chunk);
    } catch (error) {
      thrown = error;
    }
    expect(chunks).toEqual([{ delta: "from google-1" }]);
    expect(thrown).toBe(broken);
    expect(calls.map((call) => call.label)).toEqual(["google-1"]);
  });

  it("does not move on when the caller went away", async () => {
    const calls: Call[] = [];
    const controller = new AbortController();
    const first: ChatLeg = {
      ...leg(calls, "google-1"),
      // eslint-disable-next-line require-yield
      provider: async function* () {
        await Promise.resolve();
        controller.abort();
        throw new ChatProviderError("PROVIDER_UNAVAILABLE");
      },
    };
    const answer = createFailoverChatProvider({
      legs: [first, leg(calls, "openrouter")],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
    });
    await errorOf(answer(REQUEST, controller.signal));
    expect(calls).toEqual([]);
  });
});

describe("geminiRouteFor", () => {
  const gemini = openRouterChatModel(
    "gemini-3.8-flash",
    "google/gemini-3.8-flash",
    825_000n,
    4_125_000n,
    { effort: "minimal" },
  );

  function fallbackRoute(calls: Call[]): ChatRoute {
    const { provider } = leg(calls, "openrouter");
    return { provider, providerModelId: "google/gemini-3.8-flash", simulated: false };
  }

  it("asks each key in order, then OpenRouter under its own id", async () => {
    const calls: Call[] = [];
    const made: { model: ChatModel; key: string }[] = [];
    const route = geminiRouteFor({
      model: gemini,
      fallback: fallbackRoute(calls),
      keys: ["key-one", "key-two"],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
      createProvider: (model, key) => {
        made.push({ model, key });
        return leg(calls, key, { error: quota() }).provider;
      },
    });
    expect(route?.simulated).toBe(false);
    expect(made.map((entry) => [entry.key, entry.model.providerModelId])).toEqual([
      ["key-one", "gemini-3.8-flash"],
      ["key-two", "gemini-3.8-flash"],
    ]);
    if (route === undefined) throw new Error("expected a route");
    await collect(route.provider(REQUEST, new AbortController().signal));
    expect(calls).toEqual([
      { label: "key-one", providerModelId: "gemini-3.8-flash" },
      { label: "key-two", providerModelId: "gemini-3.8-flash" },
      { label: "openrouter", providerModelId: "google/gemini-3.8-flash" },
    ]);
  });

  it("is undefined without a key or for a model that is not Gemini", () => {
    const pauses = createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS });
    const createProvider = (): ChatProvider => leg([], "unused").provider;
    expect(
      geminiRouteFor({ model: gemini, fallback: undefined, keys: [], pauses, createProvider }),
    ).toBeUndefined();
    const claude = openRouterChatModel("c", "anthropic/claude-haiku-5.5", 1n, 1n, undefined);
    expect(
      geminiRouteFor({ model: claude, fallback: undefined, keys: ["k"], pauses, createProvider }),
    ).toBeUndefined();
  });

  it("serves from the keys alone when there is no OpenRouter route", async () => {
    const calls: Call[] = [];
    const route = geminiRouteFor({
      model: gemini,
      fallback: undefined,
      keys: ["key-one"],
      pauses: createPauseBook({ now: () => 0, pauseMs: GEMINI_PAUSE_MS }),
      createProvider: (_model, key) => leg(calls, key).provider,
    });
    if (route === undefined) throw new Error("expected a route");
    expect(await collect(route.provider(REQUEST, new AbortController().signal))).toEqual([
      { delta: "from key-one" },
      { finishReason: "stop" },
    ]);
  });
});

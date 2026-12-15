import { describe, expect, it } from "vitest";
import {
  ChatAnswerError,
  createChatGateway,
  MAX_ANSWER_ATTEMPTS,
  MAX_OUTPUT_CHARS_PER_TOKEN,
  type AnswerSink,
  type ChatRoute,
} from "#src/chat/chat-gateway.ts";
import {
  ChatProviderError,
  type ChatChunk,
  type ChatProvider,
  type ChatProviderErrorCode,
  type ChatProviderRequest,
} from "#src/chat/chat-provider.ts";

type Step = ChatChunk | { readonly fail: ChatProviderErrorCode };

// A stub provider: one script of steps per attempt; it records each request and signal it got.
function scripted(attempts: readonly (readonly Step[])[]) {
  const requests: ChatProviderRequest[] = [];
  const signals: AbortSignal[] = [];
  const provider: ChatProvider = async function* stub(request, signal) {
    const steps = attempts[requests.length] ?? [];
    requests.push(request);
    signals.push(signal);
    for (const step of steps) {
      await Promise.resolve();
      signal.throwIfAborted();
      if ("fail" in step) throw new ChatProviderError(step.fail);
      yield step;
    }
  };
  return { provider, requests, signals };
}

function recordingSink() {
  const events: string[] = [];
  const sink: AnswerSink = {
    begin: (isSimulated) => events.push(`begin:${String(isSimulated)}`),
    write: (delta) => events.push(delta),
  };
  return {
    events,
    sink,
    text: () => events.filter((event) => !event.startsWith("begin")).join(""),
  };
}

function gatewayFor(provider: ChatProvider, isSimulated = false) {
  const sleeps: number[] = [];
  const route: ChatRoute = { provider, providerModelId: "vendor/model-a", simulated: isSimulated };
  const gateway = createChatGateway({
    routes: new Map([["model-a", route]]),
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  });
  return { gateway, sleeps };
}

const REQUEST = { model: "model-a", prompt: "a private prompt", outputCapTokens: 16 };
const ANSWER: readonly Step[] = [{ delta: "Hel" }, { delta: "lo" }, { finishReason: "stop" }];

async function errorOf(promise: Promise<unknown>): Promise<ChatAnswerError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ChatAnswerError) return error;
    throw error;
  }
  throw new Error("expected a ChatAnswerError");
}

describe("createChatGateway", () => {
  it("retries an unavailable provider before the first delta and then answers", async () => {
    const stub = scripted([
      [{ fail: "PROVIDER_UNAVAILABLE" }],
      [{ fail: "PROVIDER_UNAVAILABLE" }],
      ANSWER,
    ]);
    const { gateway, sleeps } = gatewayFor(stub.provider);
    const out = recordingSink();
    const answer = await gateway.answer(REQUEST, out.sink, new AbortController().signal);
    expect(answer).toEqual({ finishReason: "stop", simulated: false });
    expect(stub.requests).toHaveLength(3);
    expect(sleeps).toEqual([500, 1500]);
    expect(out.events).toEqual(["begin:false", "Hel", "lo"]);
  });

  it("gives up with ANSWER_UNAVAILABLE after the last attempt, writing nothing", async () => {
    const stub = scripted(
      Array.from({ length: MAX_ANSWER_ATTEMPTS }, () => [{ fail: "PROVIDER_UNAVAILABLE" }]),
    );
    const out = recordingSink();
    const error = await errorOf(
      gatewayFor(stub.provider).gateway.answer(REQUEST, out.sink, new AbortController().signal),
    );
    expect(error.code).toBe("ANSWER_UNAVAILABLE");
    expect(error.attempts).toBe(MAX_ANSWER_ATTEMPTS);
    expect(stub.requests).toHaveLength(MAX_ANSWER_ATTEMPTS);
    expect(out.events).toEqual([]);
  });

  it("retries an invalid stream that wrote nothing", async () => {
    const stub = scripted([[{ fail: "PROVIDER_STREAM_INVALID" }], ANSWER]);
    const out = recordingSink();
    await gatewayFor(stub.provider).gateway.answer(REQUEST, out.sink, new AbortController().signal);
    expect(stub.requests).toHaveLength(2);
    expect(out.text()).toBe("Hello");
  });

  it("does not retry a rejected request", async () => {
    const stub = scripted([[{ fail: "PROVIDER_REJECTED" }], ANSWER]);
    const error = await errorOf(
      gatewayFor(stub.provider).gateway.answer(
        REQUEST,
        recordingSink().sink,
        new AbortController().signal,
      ),
    );
    expect(error.code).toBe("ANSWER_UNAVAILABLE");
    expect(stub.requests).toHaveLength(1);
  });

  it("does not retry once a delta was written, and reports ANSWER_INTERRUPTED", async () => {
    const stub = scripted([[{ delta: "Hel" }, { fail: "PROVIDER_UNAVAILABLE" }], ANSWER]);
    const out = recordingSink();
    const error = await errorOf(
      gatewayFor(stub.provider).gateway.answer(REQUEST, out.sink, new AbortController().signal),
    );
    expect(error.code).toBe("ANSWER_INTERRUPTED");
    expect(stub.requests).toHaveLength(1);
    expect(out.text()).toBe("Hel");
  });

  it("cuts an answer at the cap a provider ignores, and aborts the provider", async () => {
    const capChars = REQUEST.outputCapTokens * MAX_OUTPUT_CHARS_PER_TOKEN;
    const stub = scripted([
      [{ delta: "x".repeat(100) }, { delta: "y".repeat(capChars) }, { finishReason: "stop" }],
    ]);
    const out = recordingSink();
    const answer = await gatewayFor(stub.provider).gateway.answer(
      REQUEST,
      out.sink,
      new AbortController().signal,
    );
    expect(answer.finishReason).toBe("length");
    expect(out.text()).toHaveLength(capChars);
    expect(stub.signals[0]?.aborted).toBe(true);
  });

  it("never splits a surrogate pair at the cap", async () => {
    const capChars = REQUEST.outputCapTokens * MAX_OUTPUT_CHARS_PER_TOKEN;
    const delta = `${"x".repeat(capChars - 1)}${String.fromCodePoint(0x1d11e)}`;
    const stub = scripted([[{ delta }, { finishReason: "stop" }]]);
    const out = recordingSink();
    await gatewayFor(stub.provider).gateway.answer(REQUEST, out.sink, new AbortController().signal);
    expect(out.text()).toBe("x".repeat(capChars - 1));
  });

  it("asks the provider for at most the requested cap", async () => {
    const stub = scripted([ANSWER]);
    await gatewayFor(stub.provider).gateway.answer(
      REQUEST,
      recordingSink().sink,
      new AbortController().signal,
    );
    expect(stub.requests[0]).toEqual({
      providerModelId: "vendor/model-a",
      prompt: "a private prompt",
      maxOutputTokens: 16,
    });
  });

  it("reports a simulated route as simulated", async () => {
    const stub = scripted([ANSWER]);
    const out = recordingSink();
    const answer = await gatewayFor(stub.provider, true).gateway.answer(
      REQUEST,
      out.sink,
      new AbortController().signal,
    );
    expect(answer.simulated).toBe(true);
    expect(out.events[0]).toBe("begin:true");
  });

  it("refuses a model it does not offer with MODEL_NOT_OFFERED, calling no provider", async () => {
    const stub = scripted([ANSWER]);
    const error = await errorOf(
      gatewayFor(stub.provider).gateway.answer(
        { ...REQUEST, model: "other" },
        recordingSink().sink,
        new AbortController().signal,
      ),
    );
    expect(error.code).toBe("MODEL_NOT_OFFERED");
    expect(stub.requests).toHaveLength(0);
  });

  it("reports ANSWER_INTERRUPTED and aborts the provider when the caller goes away", async () => {
    const controller = new AbortController();
    const stub = scripted([[{ delta: "Hel" }, { delta: "lo" }, { finishReason: "stop" }]]);
    const sink: AnswerSink = {
      begin: () => undefined,
      write: () => {
        controller.abort();
      },
    };
    const error = await errorOf(
      gatewayFor(stub.provider).gateway.answer(REQUEST, sink, controller.signal),
    );
    expect(error.code).toBe("ANSWER_INTERRUPTED");
    expect(stub.signals[0]?.aborted).toBe(true);
    expect(stub.requests).toHaveLength(1);
  });
});

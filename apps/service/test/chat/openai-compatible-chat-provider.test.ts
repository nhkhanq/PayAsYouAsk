import { describe, expect, it } from "vitest";
import { ChatProviderError, type ChatChunk } from "#src/chat/chat-provider.ts";
import {
  createOpenAiCompatibleChatProvider,
  SSE_LINE_MAX_CHARS,
} from "#src/chat/openai-compatible-chat-provider.ts";

const PROVIDER_API_KEY = "sk-test-provider-api-key-for-adapter";
const PROMPT = "a private prompt";
const REQUEST = { providerModelId: "vendor/model-a", prompt: PROMPT, maxOutputTokens: 256 };
const TIMEOUTS = { firstDeltaTimeoutMs: 1000, idleTimeoutMs: 1000, answerTimeoutMs: 5000 };

type Recorded = { url: string; init: RequestInit };

const event = (value: unknown): string => `data: ${JSON.stringify(value)}\n\n`;
const deltaEvent = (content: string): string => event({ choices: [{ delta: { content } }] });
const finishEvent = (reason: string): string =>
  event({ choices: [{ delta: {}, finish_reason: reason }] });

function streamOf(parts: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part));
      controller.close();
    },
  });
}

// Assumes the provider answers a stream with HTTP 200 and an SSE body, as OpenAI-format APIs do.
function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Recorded[] = [];
  const fetchFn = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init: init ?? {} });
    return Promise.resolve(respond());
  }) as typeof fetch;
  return { calls, fetchFn };
}

function provider(
  fetchFn: typeof fetch,
  maxTokensField: "max_tokens" | "max_completion_tokens" = "max_tokens",
  timeouts = TIMEOUTS,
) {
  return createOpenAiCompatibleChatProvider({
    baseUrl: "https://provider.example/api/v1",
    providerApiKey: PROVIDER_API_KEY,
    fetch: fetchFn,
    maxTokensField,
    timeouts,
  });
}

async function collect(iterable: AsyncIterable<ChatChunk>): Promise<ChatChunk[]> {
  const chunks: ChatChunk[] = [];
  for await (const chunk of iterable) chunks.push(chunk);
  return chunks;
}

async function errorOf(iterable: AsyncIterable<ChatChunk>): Promise<ChatProviderError> {
  try {
    await collect(iterable);
  } catch (error) {
    if (error instanceof ChatProviderError) return error;
    throw error;
  }
  throw new Error("expected a ChatProviderError");
}

const sse = (parts: readonly string[]): Response =>
  new Response(streamOf(parts), { status: 200, headers: { "content-type": "text/event-stream" } });

describe("createOpenAiCompatibleChatProvider", () => {
  it("posts a streaming chat completion with the key, the prompt and the output cap", async () => {
    const { calls, fetchFn } = fakeFetch(() => sse([finishEvent("stop"), "data: [DONE]\n\n"]));
    await collect(provider(fetchFn)(REQUEST, new AbortController().signal));
    const [call] = calls;
    expect(call?.url).toBe("https://provider.example/api/v1/chat/completions");
    expect(call?.init.method).toBe("POST");
    expect(call?.init.redirect).toBe("error");
    expect(new Headers(call?.init.headers).get("authorization")).toBe(`Bearer ${PROVIDER_API_KEY}`);
    expect(JSON.parse(call?.init.body as string)).toEqual({
      model: "vendor/model-a",
      stream: true,
      messages: [{ role: "user", content: PROMPT }],
      max_tokens: 256,
    });
  });

  it("sends max_completion_tokens instead when the model takes that field", async () => {
    const { calls, fetchFn } = fakeFetch(() => sse([finishEvent("stop"), "data: [DONE]\n\n"]));
    await collect(
      provider(fetchFn, "max_completion_tokens")(REQUEST, new AbortController().signal),
    );
    const body = JSON.parse(calls[0]?.init.body as string) as Record<string, unknown>;
    expect(body.max_completion_tokens).toBe(256);
    expect(body).not.toHaveProperty("max_tokens");
  });

  it("sends the model's extra fields, which cannot replace the cap, the prompt or the model", async () => {
    const { calls, fetchFn } = fakeFetch(() => sse([finishEvent("stop"), "data: [DONE]\n\n"]));
    const answer = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: PROVIDER_API_KEY,
      fetch: fetchFn,
      maxTokensField: "max_tokens",
      extraBody: {
        reasoning: { enabled: false },
        max_tokens: 99_999,
        model: "other",
        stream: false,
      },
      timeouts: TIMEOUTS,
    });
    await collect(answer(REQUEST, new AbortController().signal));
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      reasoning: { enabled: false },
      model: "vendor/model-a",
      stream: true,
      messages: [{ role: "user", content: PROMPT }],
      max_tokens: 256,
    });
  });

  it("reports the billed cost from the closing usage chunk", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([
        finishEvent("stop"),
        'data: {"choices":[],"usage":{"cost":0.0012}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const costs: number[] = [];
    const answer = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: PROVIDER_API_KEY,
      fetch: fetchFn,
      maxTokensField: "max_tokens",
      timeouts: TIMEOUTS,
      onCost: (costUsd) => costs.push(costUsd),
    });
    expect(await collect(answer(REQUEST, new AbortController().signal))).toEqual([
      { finishReason: "stop" },
    ]);
    expect(costs).toEqual([0.0012]);
  });

  it("reports a cost once, from the last usage, when every chunk repeats it", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([
        'data: {"choices":[{"delta":{"content":"Hi"}}],"usage":{"cost":0.001}}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"cost":0.002}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const costs: number[] = [];
    const answer = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: PROVIDER_API_KEY,
      fetch: fetchFn,
      maxTokensField: "max_tokens",
      timeouts: TIMEOUTS,
      onCost: (costUsd) => costs.push(costUsd),
    });
    await collect(answer(REQUEST, new AbortController().signal));
    expect(costs).toEqual([0.002]);
  });

  it("prices the token counts when the provider reports no cost, thinking tokens as output", async () => {
    // Google's endpoint: `completion_tokens` leaves out thinking, which `total_tokens` includes.
    const { fetchFn } = fakeFetch(() =>
      sse([
        'data: {"choices":[{"delta":{"content":"Hi"}}],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10}}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":5,"total_tokens":199}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const costs: number[] = [];
    const answer = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: PROVIDER_API_KEY,
      fetch: fetchFn,
      maxTokensField: "max_tokens",
      timeouts: TIMEOUTS,
      tokenPrices: {
        inputUsdMicrosPerMillionTokens: 1_000_000n,
        outputUsdMicrosPerMillionTokens: 4_000_000n,
      },
      onCost: (costUsd) => costs.push(costUsd),
    });
    await collect(answer(REQUEST, new AbortController().signal));
    // 8 input tokens at $1 and 191 output tokens at $4 a million.
    expect(costs).toEqual([0.000772]);
  });

  it("reports no cost when there is neither a cost nor token prices to price the counts", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([
        finishEvent("stop"),
        'data: {"choices":[],"usage":{"prompt_tokens":8,"total_tokens":20}}\n\n',
        "data: [DONE]\n\n",
      ]),
    );
    const costs: number[] = [];
    const answer = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: PROVIDER_API_KEY,
      fetch: fetchFn,
      maxTokensField: "max_tokens",
      timeouts: TIMEOUTS,
      onCost: (costUsd) => costs.push(costUsd),
    });
    await collect(answer(REQUEST, new AbortController().signal));
    expect(costs).toEqual([]);
  });

  it("yields each delta, then the finish reason stop", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([
        ": keep-alive comment\n\n",
        deltaEvent("Hi"),
        deltaEvent("Hi"),
        finishEvent("stop"),
        "data: [DONE]\n\n",
      ]),
    );
    expect(await collect(provider(fetchFn)(REQUEST, new AbortController().signal))).toEqual([
      { delta: "Hi" },
      { delta: "Hi" },
      { finishReason: "stop" },
    ]);
  });

  it("yields the text of a chunk that also carries the finish reason, before it", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([
        deltaEvent("Hi"),
        event({ choices: [{ delta: { content: " there" }, finish_reason: "stop" }] }),
        "data: [DONE]\n\n",
      ]),
    );
    expect(await collect(provider(fetchFn)(REQUEST, new AbortController().signal))).toEqual([
      { delta: "Hi" },
      { delta: " there" },
      { finishReason: "stop" },
    ]);
  });

  it("reports a finish reason of length", async () => {
    const { fetchFn } = fakeFetch(() =>
      sse([deltaEvent("cut"), finishEvent("length"), "data: [DONE]\n\n"]),
    );
    const chunks = await collect(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(chunks.at(-1)).toEqual({ finishReason: "length" });
  });

  it("reads events split across chunks and with CRLF line endings", async () => {
    const whole = [deltaEvent("Hel"), deltaEvent("lo"), finishEvent("stop"), "data: [DONE]\n\n"]
      .join("")
      .replaceAll("\n", "\r\n");
    const parts = whole.match(/[\s\S]{1,7}/g) ?? [];
    const { fetchFn } = fakeFetch(() => sse(parts));
    expect(await collect(provider(fetchFn)(REQUEST, new AbortController().signal))).toEqual([
      { delta: "Hel" },
      { delta: "lo" },
      { finishReason: "stop" },
    ]);
  });

  it("throws PROVIDER_UNAVAILABLE with the status for 429 and 503", async () => {
    for (const status of [429, 503]) {
      const { fetchFn } = fakeFetch(() => new Response("busy", { status }));
      const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
      expect(error.code).toBe("PROVIDER_UNAVAILABLE");
      expect(error.httpStatus).toBe(status);
    }
  });

  it("throws PROVIDER_REJECTED for 400 and 401", async () => {
    for (const status of [400, 401]) {
      const { fetchFn } = fakeFetch(() => new Response("no", { status }));
      const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
      expect(error.code).toBe("PROVIDER_REJECTED");
      expect(error.httpStatus).toBe(status);
    }
  });

  it("throws PROVIDER_UNAVAILABLE when fetch rejects", async () => {
    const fetchFn = (() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("throws PROVIDER_UNAVAILABLE when nothing comes before the first-delta timeout", async () => {
    const fetchFn = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason as Error);
        });
      })) as typeof fetch;
    const timeouts = { firstDeltaTimeoutMs: 20, idleTimeoutMs: 20, answerTimeoutMs: 1000 };
    const error = await errorOf(
      provider(fetchFn, "max_tokens", timeouts)(REQUEST, new AbortController().signal),
    );
    expect(error.code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("throws PROVIDER_STREAM_INVALID for a data line that is not JSON", async () => {
    const { fetchFn } = fakeFetch(() => sse(["data: {not json\n\n"]));
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.code).toBe("PROVIDER_STREAM_INVALID");
  });

  it("throws PROVIDER_STREAM_INVALID for a line over the bound", async () => {
    const { fetchFn } = fakeFetch(() => sse([`data: ${"x".repeat(SSE_LINE_MAX_CHARS + 1)}`]));
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.code).toBe("PROVIDER_STREAM_INVALID");
  });

  it("throws PROVIDER_STREAM_INVALID when the stream ends without a finish reason", async () => {
    const { fetchFn } = fakeFetch(() => sse([deltaEvent("partial")]));
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.code).toBe("PROVIDER_STREAM_INVALID");
  });

  it("throws PROVIDER_UNAVAILABLE for an error event inside the stream", async () => {
    const { fetchFn } = fakeFetch(() => sse([event({ error: { message: "overloaded" } })]));
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("never puts the provider's body, the prompt or the key in the error message", async () => {
    const { fetchFn } = fakeFetch(
      () => new Response(`bad request for ${PROMPT} with ${PROVIDER_API_KEY}`, { status: 400 }),
    );
    const error = await errorOf(provider(fetchFn)(REQUEST, new AbortController().signal));
    expect(error.message).not.toContain(PROMPT);
    expect(error.message).not.toContain(PROVIDER_API_KEY);
    expect(error.message).not.toContain("bad request");
  });
});

import type { ReadableStreamReadResult } from "node:stream/web";
import {
  ChatProviderError,
  type ChatChunk,
  type ChatFinishReason,
  type ChatProvider,
} from "#src/chat-provider.ts";

export type MaxTokensField = "max_tokens" | "max_completion_tokens";

export type ChatProviderTimeouts = {
  /** From the request until the first byte of the answer body. */
  readonly firstDeltaTimeoutMs: number;
  /** Between two reads of the answer body. */
  readonly idleTimeoutMs: number;
  readonly answerTimeoutMs: number;
};

export const SSE_LINE_MAX_CHARS = 64 * 1024;

const RETRYABLE_HTTP_STATUSES = new Set([408, 409, 429]);
const DONE_PAYLOAD = "[DONE]";

type StreamEvent =
  | { readonly delta: string }
  | { readonly finishReason: ChatFinishReason }
  | { readonly costUsd: number }
  | { readonly done: true };

const invalid = (cause?: unknown): ChatProviderError =>
  new ChatProviderError("PROVIDER_STREAM_INVALID", cause === undefined ? {} : { cause });

function statusError(httpStatus: number): ChatProviderError {
  const isRetryable = RETRYABLE_HTTP_STATUSES.has(httpStatus) || httpStatus >= 500;
  return new ChatProviderError(isRetryable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_REJECTED", {
    httpStatus,
  });
}

// The OpenAI-format stream: `choices[0].delta.content` and `choices[0].finish_reason`, ending with
// `data: [DONE]`. Checked by the smoke run, not against a local primary source.
function readEvents(payload: string): readonly StreamEvent[] {
  if (payload === DONE_PAYLOAD) return [{ done: true }];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch (error) {
    throw invalid(error);
  }
  if (typeof parsed !== "object" || parsed === null) throw invalid();
  const { error, choices, usage } = parsed as Record<string, unknown>;
  if (error !== undefined && error !== null) throw new ChatProviderError("PROVIDER_UNAVAILABLE");
  if (!Array.isArray(choices)) throw invalid();
  // OpenRouter ends the stream with the use's billed cost in `usage.cost`, in US dollars.
  const cost =
    typeof usage === "object" && usage !== null
      ? (usage as Record<string, unknown>).cost
      : undefined;
  const costEvents: StreamEvent[] =
    typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? [{ costUsd: cost }] : [];
  const choice: unknown = (choices as unknown[])[0];
  if (choice === undefined) return costEvents;
  if (typeof choice !== "object" || choice === null) throw invalid();
  const { delta, finish_reason: finishReason } = choice as Record<string, unknown>;
  if (finishReason === "error") throw new ChatProviderError("PROVIDER_UNAVAILABLE");
  if (finishReason !== undefined && finishReason !== null && typeof finishReason !== "string") {
    throw invalid();
  }
  const content =
    typeof delta === "object" && delta !== null
      ? (delta as Record<string, unknown>).content
      : undefined;
  if (content !== undefined && content !== null && typeof content !== "string") throw invalid();
  // One chunk may carry the last text and the finish reason together: the text comes first.
  return [
    ...costEvents,
    ...(typeof content === "string" && content !== "" ? [{ delta: content }] : []),
    ...(typeof finishReason === "string"
      ? [{ finishReason: finishReason === "length" ? ("length" as const) : ("stop" as const) }]
      : []),
  ];
}

function payloadOf(line: string): string | undefined {
  if (!line.startsWith("data:")) return undefined;
  const value = line.slice("data:".length);
  return value.startsWith(" ") ? value.slice(1) : value;
}

async function* readLines(
  body: ReadableStream<Uint8Array>,
  onRead: () => void,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  for (;;) {
    const result: ReadableStreamReadResult<Uint8Array> = await reader.read();
    onRead();
    buffered += result.done ? decoder.decode() : decoder.decode(result.value, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    if (buffered.length > SSE_LINE_MAX_CHARS) throw invalid();
    for (const line of lines) {
      if (line.length > SSE_LINE_MAX_CHARS) throw invalid();
      yield line.endsWith("\r") ? line.slice(0, -1) : line;
    }
    if (result.done) {
      if (buffered !== "") yield buffered;
      return;
    }
  }
}

async function* readChunks(
  body: ReadableStream<Uint8Array>,
  onRead: () => void,
  onCost: ((costUsd: number) => void) | undefined,
): AsyncGenerator<ChatChunk> {
  let finishReason: ChatFinishReason | undefined;
  for await (const line of readLines(body, onRead)) {
    const payload = payloadOf(line);
    const events = payload === undefined ? [] : readEvents(payload);
    if (events.some((streamEvent) => "done" in streamEvent)) break;
    for (const streamEvent of events) {
      if ("finishReason" in streamEvent) finishReason = streamEvent.finishReason;
      else if ("costUsd" in streamEvent) onCost?.(streamEvent.costUsd);
      else if ("delta" in streamEvent) yield streamEvent;
    }
  }
  if (finishReason === undefined) throw invalid();
  yield { finishReason };
}

export function createOpenAiCompatibleChatProvider(options: {
  readonly baseUrl: string;
  readonly providerApiKey: string;
  readonly fetch: typeof fetch;
  readonly maxTokensField: MaxTokensField;
  readonly extraBody?: Readonly<Record<string, unknown>> | undefined;
  readonly timeouts: ChatProviderTimeouts;
  /** The billed cost of a use, when the provider reports one. */
  readonly onCost?: ((costUsd: number) => void) | undefined;
}): ChatProvider {
  const { baseUrl, providerApiKey, maxTokensField, timeouts } = options;
  return async function* answer(request, signal) {
    signal.throwIfAborted();
    const stalled = new AbortController();
    let timer = setTimeout(() => {
      stalled.abort();
    }, timeouts.firstDeltaTimeoutMs);
    const restartTimer = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        stalled.abort();
      }, timeouts.idleTimeoutMs);
    };
    const combined = AbortSignal.any([
      signal,
      stalled.signal,
      AbortSignal.timeout(timeouts.answerTimeoutMs),
    ]);
    try {
      const response = await options.fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        // A redirect could carry the key somewhere the operator did not configure.
        redirect: "error",
        signal: combined,
        headers: {
          authorization: `Bearer ${providerApiKey}`,
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          ...options.extraBody,
          model: request.providerModelId,
          stream: true,
          messages: [{ role: "user", content: request.prompt }],
          [maxTokensField]: request.maxOutputTokens,
        }),
      });
      // The error body is never read: it may echo the prompt or the key.
      if (!response.ok) throw statusError(response.status);
      if (response.body === null) throw invalid();
      yield* readChunks(response.body, restartTimer, options.onCost);
    } catch (error) {
      // A network error, a timeout or an abort: nothing more can be read from this attempt.
      throw error instanceof ChatProviderError
        ? error
        : new ChatProviderError("PROVIDER_UNAVAILABLE", { cause: error });
    } finally {
      clearTimeout(timer);
      // Ends the request and its body if the reader stopped early.
      stalled.abort();
    }
  };
}

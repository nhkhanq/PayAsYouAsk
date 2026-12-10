export type ChatFinishReason = "stop" | "length";
export type ChatChunk = { readonly delta: string } | { readonly finishReason: ChatFinishReason };
export type ChatProviderRequest = {
  readonly providerModelId: string;
  readonly prompt: string;
  readonly maxOutputTokens: number;
};
export type ChatProvider = (
  request: ChatProviderRequest,
  signal: AbortSignal,
) => AsyncIterable<ChatChunk>;

export type ChatProviderErrorCode =
  "PROVIDER_UNAVAILABLE" | "PROVIDER_REJECTED" | "PROVIDER_STREAM_INVALID";

/** Its message is fixed text: never the provider's body, the prompt or the key. */
export class ChatProviderError extends Error {
  override readonly name = "ChatProviderError";
  readonly code: ChatProviderErrorCode;
  readonly httpStatus: number | undefined;

  constructor(code: ChatProviderErrorCode, options: { httpStatus?: number; cause?: unknown } = {}) {
    super(
      options.httpStatus === undefined
        ? `provider error ${code}`
        : `provider error ${code} (HTTP ${String(options.httpStatus)})`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.code = code;
    this.httpStatus = options.httpStatus;
  }
}

const SIMULATED_WORDS = ["Simulated", " reply", " from", " the", " test", " model."];

// Simulated: a fixed answer, so the service can be tried end to end without a provider key.
export function createSimulatedChatProvider(): ChatProvider {
  return async function* simulated(_request, signal) {
    signal.throwIfAborted();
    for (const delta of SIMULATED_WORDS) {
      yield { delta };
      await Promise.resolve();
      signal.throwIfAborted();
    }
    yield { finishReason: "stop" };
  };
}

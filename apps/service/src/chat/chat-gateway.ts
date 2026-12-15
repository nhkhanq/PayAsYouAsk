import {
  ChatProviderError,
  type ChatFinishReason,
  type ChatProvider,
} from "#src/chat/chat-provider.ts";

export type ChatRoute = {
  readonly provider: ChatProvider;
  readonly providerModelId: string;
  readonly simulated: boolean;
};

export type AnswerSink = {
  /** Called once, before the first delta is written. */
  readonly begin: (isSimulated: boolean) => void;
  readonly write: (delta: string) => void;
};

export type ChatAnswerRequest = {
  readonly model: string;
  readonly prompt: string;
  readonly outputCapTokens: number;
};

export type ChatAnswer = { readonly finishReason: ChatFinishReason; readonly simulated: boolean };

export type ChatGateway = {
  readonly answer: (
    request: ChatAnswerRequest,
    sink: AnswerSink,
    signal: AbortSignal,
  ) => Promise<ChatAnswer>;
};

/**
 * `ANSWER_UNAVAILABLE`: nothing was written, so the same paid request can be sent again.
 * `ANSWER_INTERRUPTED`: part of an answer was written, or the caller went away.
 */
export type ChatAnswerErrorCode = "ANSWER_UNAVAILABLE" | "ANSWER_INTERRUPTED" | "MODEL_NOT_OFFERED";

export class ChatAnswerError extends Error {
  override readonly name = "ChatAnswerError";
  readonly code: ChatAnswerErrorCode;
  readonly attempts: number;
  readonly httpStatus: number | undefined;

  constructor(code: ChatAnswerErrorCode, attempts: number, cause?: unknown) {
    super(`answer error ${code}`, cause === undefined ? undefined : { cause });
    this.code = code;
    this.attempts = attempts;
    this.httpStatus = cause instanceof ChatProviderError ? cause.httpStatus : undefined;
  }
}

export const MAX_ANSWER_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [500, 1500] as const;
// A backstop to the provider's token cap, in UTF-16 code units per cap token.
export const MAX_OUTPUT_CHARS_PER_TOKEN = 8;

const isRetryable = (error: unknown): boolean =>
  error instanceof ChatProviderError && error.code !== "PROVIDER_REJECTED";

function cutAt(text: string, maxChars: number): string {
  const cut = text.slice(0, Math.max(0, maxChars));
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function createChatGateway(options: {
  readonly routes: ReadonlyMap<string, ChatRoute>;
  readonly sleep?: (ms: number) => Promise<void>;
}): ChatGateway {
  const sleep = options.sleep ?? defaultSleep;
  return {
    async answer({ model, prompt, outputCapTokens }, sink, signal) {
      const route = options.routes.get(model);
      if (route === undefined) throw new ChatAnswerError("MODEL_NOT_OFFERED", 0);
      const maxOutputChars = outputCapTokens * MAX_OUTPUT_CHARS_PER_TOKEN;
      let writtenChars = 0;
      const write = (delta: string): void => {
        if (delta === "") return;
        if (writtenChars === 0) sink.begin(route.simulated);
        sink.write(delta);
        writtenChars += delta.length;
      };
      const answered = (finishReason: ChatFinishReason): ChatAnswer => ({
        finishReason,
        simulated: route.simulated,
      });
      for (let attempt = 1; ; attempt += 1) {
        const attemptController = new AbortController();
        const attemptSignal = AbortSignal.any([signal, attemptController.signal]);
        try {
          const request = {
            providerModelId: route.providerModelId,
            prompt,
            maxOutputTokens: outputCapTokens,
          };
          for await (const chunk of route.provider(request, attemptSignal)) {
            if ("finishReason" in chunk) return answered(chunk.finishReason);
            const roomChars = maxOutputChars - writtenChars;
            if (chunk.delta.length > roomChars) {
              write(cutAt(chunk.delta, roomChars));
              attemptController.abort();
              return answered("length");
            }
            write(chunk.delta);
            signal.throwIfAborted();
          }
          throw new ChatProviderError("PROVIDER_STREAM_INVALID");
        } catch (error) {
          // Converted to an outcome: retried while nothing was written, else reported by code.
          if (signal.aborted || writtenChars > 0) {
            throw new ChatAnswerError("ANSWER_INTERRUPTED", attempt, error);
          }
          if (!isRetryable(error) || attempt >= MAX_ANSWER_ATTEMPTS) {
            throw new ChatAnswerError("ANSWER_UNAVAILABLE", attempt, error);
          }
        } finally {
          attemptController.abort();
        }
        await sleep(RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS[1]);
      }
    },
  };
}

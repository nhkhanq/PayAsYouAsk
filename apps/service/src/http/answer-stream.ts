import type { ServerResponse } from "node:http";
import { type AnswerSink, type ChatAnswer, ChatAnswerError } from "#src/chat/chat-gateway.ts";
import { INTERRUPTED, type Reply, RETRY_AFTER_SEC, type Sent } from "#src/http/replies.ts";
import type { Logger } from "#src/logging/logger.ts";

const NDJSON_HEADERS = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-store",
};

export const PAID_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Nothing more is charged: " +
  "send the same request again with the same payment.";
export const FREE_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Your free try was not used: send the same request again.";
export const CREDIT_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Not charged: send the same request again.";

export const unavailableReply = (message: string): Reply => ({
  status: 503,
  body: { error: "ANSWER_UNAVAILABLE", message },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

export type AnswerStream = {
  readonly sink: AnswerSink;
  readonly signal: AbortSignal;
  readonly hasBegun: () => boolean;
  readonly finish: (
    model: string,
    answer: ChatAnswer,
    fields?: Readonly<Record<string, unknown>>,
  ) => void;
  readonly interrupt: () => void;
};

// Headers go out with the first delta, so a failure before it can still be answered with a 503.
export function openAnswerStream(
  response: ServerResponse,
  headers: Readonly<Record<string, string>>,
  interruptFields: Readonly<Record<string, unknown>> = {},
): AnswerStream {
  const controller = new AbortController();
  // The client left: stop the provider call instead of paying for an answer nobody reads.
  response.on("close", () => {
    if (!response.writableFinished) controller.abort();
  });
  let hasBegun = false;
  const begin = (isSimulated: boolean): void => {
    if (hasBegun) return;
    hasBegun = true;
    response.writeHead(200, {
      ...NDJSON_HEADERS,
      ...headers,
      ...(isSimulated ? { "x-simulated": "true" } : {}),
    });
  };
  const line = (value: unknown): string => `${JSON.stringify(value)}\n`;
  return {
    signal: controller.signal,
    sink: {
      begin,
      write: (delta) => {
        response.write(line({ delta }));
      },
    },
    hasBegun: () => hasBegun,
    finish: (model, answer, fields = {}) => {
      begin(answer.simulated);
      const label = answer.simulated ? { simulated: true } : {};
      const done = { done: true, model, finishReason: answer.finishReason, ...label, ...fields };
      response.end(line(done));
    },
    interrupt: () => {
      response.end(line({ error: "ANSWER_INTERRUPTED", ...interruptFields }));
    },
  };
}

// Converts a failed answer to an outcome: a 503 before the first delta, else a last error line.
// Any other error is unexpected and rethrown.
export function answerFailed(
  error: unknown,
  stream: AnswerStream,
  logger: Logger,
  unavailableMessage: string,
): Reply | Sent {
  const isAnswerOutcome =
    error instanceof ChatAnswerError &&
    (error.code === "ANSWER_UNAVAILABLE" || error.code === "ANSWER_INTERRUPTED");
  if (!isAnswerOutcome) throw error;
  const fields = {
    code: error.code,
    attempt: error.attempts,
    ...(error.httpStatus === undefined ? {} : { httpStatus: error.httpStatus }),
  };
  if (stream.hasBegun()) {
    logger.warn("answer interrupted", fields);
    stream.interrupt();
    return INTERRUPTED;
  }
  logger.warn("answer unavailable", { ...fields, code: "ANSWER_UNAVAILABLE" });
  return unavailableReply(unavailableMessage);
}

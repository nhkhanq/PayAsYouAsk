import type { ServerResponse } from "node:http";
import type { AnswerSink, ChatAnswer } from "#src/chat/chat-gateway.ts";
import {
  answerFailed,
  FREE_UNAVAILABLE_MESSAGE,
  openAnswerStream,
  unavailableReply,
} from "#src/http/answer-stream.ts";
import type { ChatRequest } from "#src/http/read-request.ts";
import {
  alreadyServedReply,
  bodyRefusal,
  capReply,
  isCapRefusal,
  isoOf,
  type Reply,
  retryAfter,
  type Sent,
  SERVED,
  waitReply,
} from "#src/http/replies.ts";
import type { Logger } from "#src/logging/logger.ts";
import { createPendingChallenges } from "#src/payments/pending-challenges.ts";
import { type FreeTryRefusalCode, hashDevice, type UsageLedger } from "#src/usage/usage-ledger.ts";

export type ServeFreeTry = (
  request: ChatRequest,
  sink: AnswerSink,
  signal: AbortSignal,
) => Promise<ChatAnswer>;
export const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
// A served free try is remembered, without its answer, for a retry with the same Idempotency-Key.
export const FREE_TRY_REPLAY_MS = 600_000;
export const MAX_FREE_TRY_REPLAYS = 10_000;

/**
 * A free try refused for a reason that paying solves (tries used up, or a model that is not free).
 * With `Pay-If-Not-Free: 1` the request goes on as a paid one; without it, it is refused and holds
 * nothing, so a client that only wanted a free try never takes a cap unit.
 */
type PayInstead = { readonly code: FreeTryRefusalCode; readonly resumesAtMs: number };

const PAY_HINT = "To pay for it instead, send it again with Pay-If-Not-Free: 1.";

export function notFreeReply({ code, resumesAtMs }: PayInstead, nowMs: number): Reply {
  if (code === "FREE_TRY_MODEL_ONLY") {
    return {
      status: 400,
      body: {
        error: code,
        message: `Free tries are for the low-cost model only. Nothing was charged. ${PAY_HINT}`,
      },
    };
  }
  const resumesAt = isoOf(resumesAtMs);
  const used =
    code === "FREE_TRIES_EXHAUSTED"
      ? "This device has used its free tries for today."
      : "Free tries are used up for today.";
  return {
    status: 429,
    body: {
      error: code,
      message: `${used} They reset at ${resumesAt}. Nothing was charged. ${PAY_HINT}`,
      resumesAt,
    },
    headers: { "retry-after": retryAfter(resumesAtMs, nowMs) },
  };
}

export const payInsteadHeaders = ({ code, resumesAtMs }: PayInstead): Record<string, string> => ({
  "x-free-try-refused": code,
  ...(code === "FREE_TRY_MODEL_ONLY" ? {} : { "x-free-tries-reset-at": isoOf(resumesAtMs) }),
});

// `busy`: no try was taken because the replay table is full; a client that will pay can still pay.
export type FreeTryOutcome =
  Reply | Sent | { readonly payInstead: PayInstead } | { readonly busy: "REPLAY_TABLE_FULL" };

// A retry finds only whether the first was served: the answer itself is never kept.
export const replayOf = (outcome: FreeTryOutcome): FreeTryOutcome => {
  if (!("sent" in outcome)) return outcome;
  return outcome.isServed ? alreadyServedReply : unavailableReply(FREE_UNAVAILABLE_MESSAGE);
};
export type FreeTryReplay = {
  readonly bodyHash: string;
  readonly outcome: Promise<FreeTryOutcome>;
};

export type FreeTries = {
  readonly ledger: Pick<UsageLedger, "takeFreeTry" | "refundFreeTry">;
  readonly deviceKey: Uint8Array;
  readonly serve: ServeFreeTry;
};

export type TakeFreeTry = (
  deviceId: string,
  chatRequest: ChatRequest,
  request: {
    readonly bodyHash: string;
    readonly idempotencyKey: string | undefined;
    readonly shouldKeepNotFree: boolean;
  },
  response: ServerResponse,
  logger: Logger,
) => Promise<FreeTryOutcome>;

export function createTakeFreeTry(free: FreeTries, now: () => number): TakeFreeTry {
  const freeTryReplays = createPendingChallenges<FreeTryReplay>({
    maxEntries: MAX_FREE_TRY_REPLAYS,
  });

  // Takes one free try and serves it. A refusal that paying solves comes back as `payInstead`.
  const freeTry = async (
    deviceHash: string,
    chatRequest: ChatRequest,
    response: ServerResponse,
    logger: Logger,
  ): Promise<FreeTryOutcome> => {
    const nowMs = now();
    const taken = free.ledger.takeFreeTry(deviceHash, chatRequest.model, nowMs);
    if ("wait" in taken) return waitReply(taken.wait);
    if ("refuse" in taken) {
      const { refuse, resumesAtMs } = taken;
      logger.info("free try refused", { code: refuse });
      // A paid request would meet the same cap, so the cap is the answer.
      if (isCapRefusal(refuse)) {
        return capReply(refuse, resumesAtMs, nowMs);
      }
      return { payInstead: { code: refuse, resumesAtMs } };
    }
    const { remaining } = taken.ok;
    const stream = openAnswerStream(response, { "x-free-tries-remaining": String(remaining) });
    try {
      const answer = await free.serve(chatRequest, stream.sink, stream.signal);
      stream.finish(chatRequest.model, answer);
      logger.info("free try served", { remaining });
      return SERVED;
    } catch (error) {
      // Given back only when nothing was sent: part of an answer already cost a provider call.
      if (!stream.hasBegun()) free.ledger.refundFreeTry(deviceHash, chatRequest.model, nowMs);
      return answerFailed(error, stream, logger, FREE_UNAVAILABLE_MESSAGE);
    }
  };

  // Kept per Idempotency-Key: a served try (a retry gets FREE_TRY_ALREADY_SERVED), and a paid
  // challenge given instead (`shouldKeepNotFree`), so its retry is never served free while that
  // challenge holds its unit. Any other refusal or an error is decided again.
  return (deviceId, chatRequest, request, response, logger) => {
    if (!DEVICE_ID_PATTERN.test(deviceId)) {
      return Promise.resolve(bodyRefusal("FREE_TRY_DEVICE_INVALID"));
    }
    const deviceHash = hashDevice(free.deviceKey, deviceId);
    const { bodyHash, idempotencyKey, shouldKeepNotFree } = request;
    if (idempotencyKey === undefined) {
      return freeTry(deviceHash, chatRequest, response, logger);
    }
    // Scoped to the device, so one device's key never replays another device's answer.
    const replayKey = `${deviceHash}:${idempotencyKey}`;
    const nowMs = now();
    const known = freeTryReplays.get(replayKey, nowMs)?.value;
    if (known !== undefined) {
      return known.bodyHash === bodyHash
        ? known.outcome.then(replayOf)
        : Promise.resolve({ status: 400, body: { error: "IDEMPOTENCY_KEY_REUSED" } });
    }
    // The entry is stored before the try is taken, so a parallel retry finds it and waits for it.
    let settle: { resolve: (value: FreeTryOutcome) => void; reject: (error: unknown) => void } = {
      resolve: () => undefined,
      reject: () => undefined,
    };
    const outcome = new Promise<FreeTryOutcome>((resolve, reject) => {
      settle = { resolve, reject };
    });
    const isStored = freeTryReplays.set(
      replayKey,
      { expiresAtMs: nowMs + FREE_TRY_REPLAY_MS, value: { bodyHash, outcome } },
      nowMs,
    );
    // Full table: without a replay entry a retry could take a second try, so take none now.
    if (!isStored) return Promise.resolve({ busy: "REPLAY_TABLE_FULL" });
    const forget = (): void => {
      freeTryReplays.delete(replayKey);
    };
    freeTry(deviceHash, chatRequest, response, logger).then(
      (result) => {
        const isServed = "sent" in result && result.isServed;
        if (!isServed && !(shouldKeepNotFree && "payInstead" in result)) forget();
        settle.resolve(result);
      },
      (error: unknown) => {
        forget();
        settle.reject(error);
      },
    );
    return outcome;
  };
}

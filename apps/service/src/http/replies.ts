import type { ServerResponse } from "node:http";
import { formatF402Challenge } from "@payasyouask/core";
import type { Logger } from "#src/logging/logger.ts";
import type { ChallengeResult, WaitCode } from "#src/payments/f402-gate.ts";
import type { CapRefusalCode } from "#src/usage/usage-ledger.ts";

export const RETRY_AFTER_SEC = 2;

type BodyRefusalCode =
  | "BODY_TOO_LARGE"
  | "BODY_INVALID"
  | "PROMPT_TOO_LONG"
  | "IDEMPOTENCY_KEY_INVALID"
  | "FREE_TRY_DEVICE_INVALID";

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

export type Reply = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
};

// The response was already written as an answer stream.
export type Sent = { readonly sent: true; readonly isServed: boolean };
export const SERVED: Sent = { sent: true, isServed: true };
export const INTERRUPTED: Sent = { sent: true, isServed: false };

export const moderationUnavailableReply: Reply = {
  status: 503,
  body: {
    error: "MODERATION_UNAVAILABLE",
    message: "We could not check this request yet. Not charged: send it again shortly.",
  },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
};

export const alreadyServedReply: Reply = {
  status: 409,
  body: {
    error: "FREE_TRY_ALREADY_SERVED",
    message: "This free try was already answered. No second try was taken.",
  },
};

export const waitReply = (code: WaitCode): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

// We cannot quote: nothing was refused about the request, so the client asks again shortly.
export const rateReply = (code: "RATE_STALE" | "RATE_MISSING"): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

export const bodyRefusal = (code: BodyRefusalCode): Reply => ({
  status: 400,
  body: { error: code },
});

export const isoOf = (ms: number): string => new Date(ms).toISOString();

export const retryAfter = (resumesAtMs: number, nowMs: number): string =>
  String(Math.max(1, Math.ceil((resumesAtMs - nowMs) / 1000)));

export const isCapRefusal = (code: string): code is CapRefusalCode =>
  code === "MODEL_CAP_REACHED" || code === "DAILY_CAP_REACHED" || code === "SERVICE_PAUSED";

const CAP_SUBJECT: Readonly<Record<CapRefusalCode, string>> = {
  MODEL_CAP_REACHED: "This model is paused for today.",
  DAILY_CAP_REACHED: "Service is paused for today.",
  SERVICE_PAUSED: "Service is paused for a few minutes while its AI provider is topped up.",
};

// A cap pauses a model or the whole service until the next UTC day, a pause until the next check;
// nothing was charged.
export function capReply(code: CapRefusalCode, resumesAtMs: number, nowMs: number): Reply {
  const resumesAt = isoOf(resumesAtMs);
  return {
    status: 503,
    body: {
      error: code,
      message: `${CAP_SUBJECT[code]} Try again at ${resumesAt}. Nothing was charged.`,
      resumesAt,
    },
    headers: { "retry-after": retryAfter(resumesAtMs, nowMs) },
  };
}

// One client holds too many unpaid challenges. Other clients are not affected; nothing was charged.
export function unpaidReply(resumesAtMs: number, nowMs: number): Reply {
  const resumesAt = isoOf(resumesAtMs);
  return {
    status: 429,
    body: {
      error: "TOO_MANY_UNPAID",
      message:
        `Too many unpaid requests are open. Pay one of them, or ask again at ${resumesAt}. ` +
        "Nothing was charged.",
      resumesAt,
    },
    headers: { "retry-after": retryAfter(resumesAtMs, nowMs) },
  };
}

export function challengeReply(
  result: ChallengeResult,
  logger: Logger,
  hasHash: boolean,
  nowMs: number,
): Reply {
  if ("wait" in result) return waitReply(result.wait);
  if ("refuse" in result) {
    if (result.refuse === "RATE_STALE" || result.refuse === "RATE_MISSING") {
      return rateReply(result.refuse);
    }
    if (isCapRefusal(result.refuse)) {
      return capReply(result.refuse, result.resumesAtMs ?? nowMs, nowMs);
    }
    if (result.refuse === "TOO_MANY_UNPAID") {
      return unpaidReply(result.resumesAtMs ?? nowMs, nowMs);
    }
    if (result.refuse === "INVOICE_ABOVE_QUOTE")
      return { status: 502, body: { error: result.refuse } };
    return { status: 400, body: { error: result.refuse } };
  }
  const { token, invoiceAddress, paymentHashHex, priceShannons, feeShannons, totalShannons } =
    result.ok;
  const paymentHash = paymentHashHex.slice(2);
  logger.info("payment required", { paymentHash });
  return {
    status: 402,
    body: {
      error: "PAYMENT_REQUIRED",
      priceShannons: String(priceShannons),
      feeShannons: String(feeShannons),
      totalShannons: String(totalShannons),
      validUntilMs: result.ok.validUntilMs,
      ...(hasHash ? { paymentHash } : {}),
    },
    headers: { "www-authenticate": formatF402Challenge({ token, invoice: invoiceAddress }) },
  };
}

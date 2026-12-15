import type { IncomingMessage } from "node:http";
import { CREDIT_HELD_BY, creditAccountId, parseCreditKey } from "@payasyouask/core";
import type { AnswerSink, ChatAnswer, ChatAnswerRequest } from "#src/chat/chat-gateway.ts";
import type { CreditHistoryEntry, CreditLedger } from "#src/credit/credit-ledger.ts";
import type { CreditSpender, SpendRefusalCode } from "#src/credit/credit-spender.ts";
import type {
  ConfirmRefusalCode,
  CreditTopUps,
  CreditWaitCode,
  TopUpRefusalCode,
} from "#src/credit/credit-topups.ts";
import { readBody } from "#src/http/read-request.ts";
import {
  bodyRefusal,
  capReply,
  isCapRefusal,
  rateReply,
  type Reply,
  RETRY_AFTER_SEC,
  unpaidReply,
} from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { ImageGenerator } from "#src/media/image-generator.ts";
import type { CapRefusalCode } from "#src/usage/usage-ledger.ts";

export type ServeCreditChat = (
  request: ChatAnswerRequest,
  sink: AnswerSink,
  signal: AbortSignal,
) => Promise<ChatAnswer>;

export type CreditOptions = {
  readonly ledger: Pick<CreditLedger, "view">;
  readonly topUps: CreditTopUps;
  readonly chat: CreditSpender;
  readonly serveChat: ServeCreditChat;
  readonly images?: {
    readonly spender: CreditSpender;
    readonly generate: ImageGenerator;
    /** Generation runs within the request; past this it is stopped and not charged. */
    readonly timeoutMs: number;
  };
  readonly capUsdCents: bigint;
  /** True while the cap and prices are placeholders. */
  readonly isSimulated: boolean;
};
export const CONFIRM_PATH_PATTERN = /^\/v1\/credit\/topups\/(0x[0-9a-f]{64})\/confirm$/;
const CREDIT_SCHEME = "Credit ";
const USD_CENTS_PATTERN = /^\d{1,7}$/;

type CreditRefusalCode = TopUpRefusalCode | ConfirmRefusalCode | SpendRefusalCode;

const CREDIT_REFUSAL_STATUS: Readonly<
  Record<
    Exclude<CreditRefusalCode, "RATE_STALE" | "RATE_MISSING" | CapRefusalCode | "TOO_MANY_UNPAID">,
    number
  >
> = {
  ACCOUNT_INVALID: 400,
  CREDIT_VALUE_INVALID: 400,
  REDEMPTION_ID_INVALID: 400,
  MODEL_UNKNOWN: 400,
  CREDIT_KEY_INVALID: 401,
  CREDIT_ACCOUNT_UNKNOWN: 401,
  CREDIT_INSUFFICIENT: 402,
  TOPUP_UNKNOWN: 404,
  CREDIT_CAP_REACHED: 409,
  REDEMPTION_ID_REUSED: 409,
  TOPUP_ALREADY_CREDITED: 409,
  TOPUP_NOT_PAID: 409,
  INVOICE_ABOVE_QUOTE: 502,
};

const CREDIT_REFUSAL_MESSAGE: Partial<Record<CreditRefusalCode, string>> = {
  CREDIT_INSUFFICIENT: "Not enough credit for this use. Not charged.",
  CREDIT_CAP_REACHED: "This would take the credit above its cap. Nothing was paid.",
};

export const heldByHeaders = (chargedUsdMicros: bigint): Record<string, string> => ({
  "x-credit-held-by": CREDIT_HELD_BY,
  "x-credit-charged-usd-micros": String(chargedUsdMicros),
});

export const creditWaitReply = (code: CreditWaitCode): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

export function creditRefusalReply(
  result: { readonly refuse: CreditRefusalCode; readonly resumesAtMs?: number },
  nowMs: number,
): Reply {
  const { refuse } = result;
  if (refuse === "RATE_STALE" || refuse === "RATE_MISSING") return rateReply(refuse);
  if (isCapRefusal(refuse)) {
    return capReply(refuse, result.resumesAtMs ?? nowMs, nowMs);
  }
  if (refuse === "TOO_MANY_UNPAID") return unpaidReply(result.resumesAtMs ?? nowMs, nowMs);
  const message = CREDIT_REFUSAL_MESSAGE[refuse];
  return {
    status: CREDIT_REFUSAL_STATUS[refuse],
    body: { error: refuse, ...(message === undefined ? {} : { message }) },
  };
}

const historyView = (entry: CreditHistoryEntry) => ({
  kind: entry.kind,
  amountUsdMicros: String(entry.amountUsdMicros),
  ...(entry.model === undefined ? {} : { model: entry.model }),
  atMs: entry.atMs,
  balanceAfterUsdMicros: String(entry.balanceAfterUsdMicros),
});

export const creditKeyOf = (authorization: string | undefined): string | undefined =>
  authorization?.startsWith(CREDIT_SCHEME) === true
    ? authorization.slice(CREDIT_SCHEME.length)
    : undefined;

type TopUpBody = {
  readonly accountId: string;
  readonly valueUsdCents: bigint;
  readonly redemptionId: string;
};

type TopUpBodyRefusal = {
  readonly refuse:
    "BODY_INVALID" | "ACCOUNT_INVALID" | "REDEMPTION_ID_INVALID" | "CREDIT_VALUE_INVALID";
};

export function parseTopUpBody(body: Buffer): TopUpBody | TopUpBodyRefusal {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    // Not JSON is a client error, answered as BODY_INVALID.
    return { refuse: "BODY_INVALID" };
  }
  if (typeof parsed !== "object" || parsed === null) return { refuse: "BODY_INVALID" };
  const { accountId, valueUsdCents, redemptionId } = parsed as Record<string, unknown>;
  if (typeof accountId !== "string") return { refuse: "ACCOUNT_INVALID" };
  if (typeof redemptionId !== "string") return { refuse: "REDEMPTION_ID_INVALID" };
  if (typeof valueUsdCents !== "string" || !USD_CENTS_PATTERN.test(valueUsdCents)) {
    return { refuse: "CREDIT_VALUE_INVALID" };
  }
  return { accountId, valueUsdCents: BigInt(valueUsdCents), redemptionId };
}

export function creditRoutes(
  credit: CreditOptions,
  { now, clientOf }: Pick<RouteDeps, "now" | "clientOf">,
): Route {
  const creditView = (request: IncomingMessage): Reply => {
    const creditKey = creditKeyOf(request.headers.authorization);
    const key = creditKey === undefined ? undefined : parseCreditKey(creditKey);
    if (key === undefined || "refuse" in key) {
      return creditRefusalReply({ refuse: "CREDIT_KEY_INVALID" }, now());
    }
    const view = credit.ledger.view(creditAccountId(key.ok), now());
    if (view === undefined) return creditRefusalReply({ refuse: "CREDIT_ACCOUNT_UNKNOWN" }, now());
    return {
      status: 200,
      body: {
        heldBy: CREDIT_HELD_BY,
        balanceUsdMicros: String(view.balanceUsdMicros),
        reservedUsdMicros: String(view.reservedUsdMicros),
        pendingTopUpUsdMicros: String(view.pendingTopUpUsdMicros),
        capUsdCents: String(credit.capUsdCents),
        history: view.history.map(historyView),
        ...(credit.isSimulated ? { simulated: true } : {}),
      },
    };
  };

  const issueTopUp = async (request: IncomingMessage, logger: Logger): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const parsed = parseTopUpBody(body);
    if ("refuse" in parsed) {
      return parsed.refuse === "BODY_INVALID"
        ? bodyRefusal(parsed.refuse)
        : creditRefusalReply({ refuse: parsed.refuse }, now());
    }
    const client = clientOf(request, logger);
    const result = await credit.topUps.issue({
      ...parsed,
      ...(client === undefined ? {} : { client }),
    });
    const account = parsed.accountId.slice(0, 12);
    if ("wait" in result) return creditWaitReply(result.wait);
    if ("refuse" in result) {
      logger.info("credit top-up refused", { account, code: result.refuse });
      return creditRefusalReply(result, now());
    }
    const { paymentHashHex, invoiceAddress, amountShannons, valueUsdCents } = result.ok;
    logger.info("credit top-up issued", { account, paymentHash: paymentHashHex.slice(2) });
    return {
      status: 201,
      body: {
        paymentHash: paymentHashHex,
        invoice: invoiceAddress,
        amountShannons: String(amountShannons),
        valueUsdCents: String(valueUsdCents),
        heldBy: CREDIT_HELD_BY,
      },
    };
  };

  const confirmTopUp = async (paymentHashHex: string, logger: Logger): Promise<Reply> => {
    const result = await credit.topUps.confirm(paymentHashHex);
    if ("wait" in result) return creditWaitReply(result.wait);
    if ("refuse" in result) return creditRefusalReply(result, now());
    logger.info("credit top-up credited", { paymentHash: paymentHashHex.slice(2) });
    return {
      status: 200,
      body: {
        status: "credited",
        balanceUsdMicros: String(result.ok.balanceUsdMicros),
        heldBy: CREDIT_HELD_BY,
      },
    };
  };

  return ({ request, logger, path }) => {
    if (request.method === "GET" && path === "/v1/credit") return creditView(request);
    if (request.method !== "POST") return undefined;
    if (path === "/v1/credit/topups") return issueTopUp(request, logger);
    const confirmHash = CONFIRM_PATH_PATTERN.exec(path)?.[1];
    return confirmHash === undefined ? undefined : confirmTopUp(confirmHash, logger);
  };
}

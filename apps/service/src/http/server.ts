import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  CREDIT_HELD_BY,
  creditAccountId,
  formatF402Challenge,
  isPromptWithinCap,
  parseCreditKey,
  PROMPT_MAX_BYTES,
  syncIdOfToken,
  type F402Grant,
} from "@payasyouask/core";
import {
  ChatAnswerError,
  type AnswerSink,
  type ChatAnswer,
  type ChatAnswerRequest,
  type ChatGateway,
} from "#src/chat/chat-gateway.ts";
import type { CreditHistoryEntry, CreditLedger } from "#src/credit/credit-ledger.ts";
import type { CreditSpender, SpendRefusalCode } from "#src/credit/credit-spender.ts";
import type {
  ConfirmRefusalCode,
  CreditTopUps,
  CreditWaitCode,
  TopUpRefusalCode,
} from "#src/credit/credit-topups.ts";
import {
  isImageAspectRatio,
  type GeneratedImage,
  type ImageAspectRatio,
  type ImageGenerator,
} from "#src/media/image-generator.ts";
import type { ImageContentRefusal, ImageJobs } from "#src/media/image-jobs.ts";
import type {
  AuthorizeResult,
  ChallengeResult,
  F402Gate,
  WaitCode,
} from "#src/payments/f402-gate.ts";
import type { Logger } from "#src/logging/logger.ts";
import { ModerationUnavailableError, type Moderation } from "#src/chat/moderation.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { Quote } from "#src/pricing/quote.ts";
import {
  SHARE_ID_PATTERN,
  type ShareRefusalCode,
  type ShareStore,
} from "#src/sharing/share-store.ts";
import type { SyncStore } from "#src/sync/sync-store.ts";
import type { Tool, ToolOutput } from "#src/tools/tools.ts";
import { clientKeyFromHeader, clientKeyOf, isLocalAddress } from "#src/http/client-address.ts";
import type { ChannelRoutesResult } from "#src/payments/channel-routes.ts";
import type { NodeProbe, NodeReachability } from "#src/payments/node-probe.ts";
import { createPendingChallenges } from "#src/payments/pending-challenges.ts";
import {
  hashDevice,
  type CapRefusalCode,
  type FreeTryRefusalCode,
  type UsageLedger,
} from "#src/usage/usage-ledger.ts";

export type ChatRequest = { readonly model: string; readonly prompt: string };
export type ServeUse = (
  grant: F402Grant,
  request: ChatRequest,
  sink: AnswerSink,
  signal: AbortSignal,
) => Promise<ChatAnswer>;
export type ServeFreeTry = (
  request: ChatRequest,
  sink: AnswerSink,
  signal: AbortSignal,
) => Promise<ChatAnswer>;

// The cap a paid use gets is the one bound in its token, never the current table's.
export const serveFromGateway =
  (gateway: ChatGateway): ServeUse =>
  (grant, request, sink, signal) =>
    gateway.answer(
      { model: grant.model, prompt: request.prompt, outputCapTokens: grant.outputCapTokens },
      sink,
      signal,
    );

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

export type ServiceServerOptions = {
  readonly logger: Logger;
  readonly probeNode: NodeProbe;
  readonly gate: F402Gate;
  readonly serveUse: ServeUse;
  readonly images?: ImageJobs;
  /**
   * Turns a model alias such as `auto` into the model that serves the prompt; a name that is not
   * an alias comes back unchanged. The same body always resolves the same way, so a paid retry
   * meets the model its token was issued for.
   */
  readonly resolveModel?: (model: string, prompt: string) => string;
  /** Every model that can be quoted, for `GET /v1/quotes`. */
  readonly quotes?: QuoteBook;
  /** Without it, `Free-Try-Device` is ignored and every chat request is paid. */
  readonly freeTries?: {
    readonly ledger: Pick<UsageLedger, "takeFreeTry" | "refundFreeTry">;
    readonly deviceKey: Uint8Array;
    readonly serve: ServeFreeTry;
  };
  /** Without it, `/operator/spending` does not exist. */
  readonly operator?: {
    readonly token: string;
    readonly view: (nowMs: number, days: number) => unknown;
  };
  /** Lowercase header a trusted proxy sets to the caller's address; unset, the TCP peer is it. */
  readonly clientAddressHeader?: string;
  readonly now?: () => number;
  readonly healthProbeTimeoutMs?: number;
  /** Without it, `GET /v1/routes` does not exist. */
  readonly channelRoutes?: () => Promise<ChannelRoutesResult>;
  /** Without it, the `/v1/credit` routes do not exist and `Authorization: Credit` is refused. */
  readonly credit?: CreditOptions;
  /** Checks every chat and image prompt before anything is charged; without it, none is checked. */
  readonly moderation?: Moderation;
  /**
   * The longest chat prompt a model name is sold for; without it, every model takes
   * `PROMPT_MAX_BYTES`. The token binds the model, so a long prompt is paid at its own price.
   */
  readonly promptMaxBytesOf?: (model: string) => number;
  /** Without it, the `/v1/shares` routes do not exist. */
  readonly shares?: ShareStore;
  /** Without it, `/v1/sync` does not exist. */
  readonly sync?: SyncOptions;
  /** Without it, the `/v1/tools` routes do not exist. */
  readonly tools?: ToolsOptions;
};

export type SyncOptions = { readonly store: SyncStore; readonly maxBytes: number };

/** Paid tools for agents: a gate and a quote book of their own, priced by tool name. */
export type ToolsOptions = {
  readonly gate: F402Gate;
  readonly book: QuoteBook;
  readonly list: readonly Tool[];
  /** The longest a paid call may run before it is answered as not served yet. */
  readonly runTimeoutMs?: number;
};

const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3000;
const BODY_MAX_BYTES = 16 * 1024;
// An app-building prompt carries a project's files; JSON escaping can more than double its bytes.
const CHAT_BODY_MAX_BYTES = 256 * 1024;
const RETRY_AFTER_SEC = 2;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const OPERATOR_DAYS = { min: 1, max: 31, fallback: 7 };
// A served free try is remembered, without its answer, for a retry with the same Idempotency-Key.
const FREE_TRY_REPLAY_MS = 600_000;
const MAX_FREE_TRY_REPLAYS = 10_000;
// A page of up to 512 KiB, JSON-escaped.
const SHARE_BODY_MAX_BYTES = 2 * 1024 * 1024;
const SHARE_PATH_PATTERN = /^\/v1\/shares\/([^/]+)$/;
// The page is someone's own code: it runs with no origin, so it can read nothing of this site.
const SHARE_POLICY =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";
const SHARE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": SHARE_POLICY,
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "cache-control": "no-store",
} as const;
const IMAGE_PATH_PATTERN = /^\/v1\/images\/(?:0x)?([0-9a-f]{64})(\/content)?$/;
const TOOL_PATH_PATTERN = /^\/v1\/tools\/([a-z0-9-]{1,64})$/;
const DEFAULT_TOOL_RUN_TIMEOUT_MS = 60_000;
const TOOL_UNAVAILABLE_MESSAGE =
  "Paid, but the tool could not run. Send the same request with the same Authorization again; " +
  "it is not charged twice.";
const CONFIRM_PATH_PATTERN = /^\/v1\/credit\/topups\/(0x[0-9a-f]{64})\/confirm$/;
const CREDIT_SCHEME = "Credit ";
const USD_CENTS_PATTERN = /^\d{1,7}$/;

const IMAGE_CONTENT_STATUS: Readonly<Record<ImageContentRefusal, number>> = {
  TOKEN_MALFORMED: 401,
  TOKEN_SIGNATURE_INVALID: 401,
  TOKEN_EXPIRED: 401,
  PREIMAGE_MISMATCH: 401,
  TOKEN_REUSED: 401,
  TOKEN_JOB_MISMATCH: 401,
  JOB_UNKNOWN: 404,
  IMAGE_NOT_DELIVERED: 409,
};

type BodyRefusalCode =
  | "BODY_TOO_LARGE"
  | "BODY_INVALID"
  | "PROMPT_TOO_LONG"
  | "IDEMPOTENCY_KEY_INVALID"
  | "FREE_TRY_DEVICE_INVALID";

async function probeWithin(probeNode: NodeProbe, timeoutMs: number): Promise<NodeReachability> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<NodeReachability>((resolve) => {
    timer = setTimeout(() => {
      resolve("unknown");
    }, timeoutMs);
  });
  try {
    return await Promise.race([probeNode(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

const SYNC_AUTH_PATTERN = /^Sync ([A-Za-z0-9_-]{43})$/;
const SYNC_VERSION_PATTERN = /^\d{1,9}$/;
const SYNC_REFUSAL_STATUS = {
  SYNC_VERSION_CONFLICT: 409,
  SYNC_RATE_LIMITED: 429,
  SYNC_FULL: 507,
} as const;

// A sealed snapshot is opaque bytes: the service checks the token's form, the size and the version.
async function syncRoute(
  sync: SyncOptions,
  request: IncomingMessage,
  response: ServerResponse,
  logger: Logger,
): Promise<void> {
  const token = SYNC_AUTH_PATTERN.exec(request.headers.authorization ?? "")?.[1];
  const id = token === undefined ? undefined : syncIdOfToken(token);
  if (id === undefined) {
    sendJson(response, 401, { error: "SYNC_TOKEN_INVALID" });
    return;
  }
  if (request.method === "GET") {
    const record = sync.store.get(id);
    response.writeHead(record === undefined ? 204 : 200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
      "x-sync-version": String(record?.version ?? 0),
    });
    response.end(record === undefined ? undefined : Buffer.from(record.bytes));
    return;
  }
  const base = request.headers["x-sync-base-version"];
  if (typeof base !== "string" || !SYNC_VERSION_PATTERN.test(base)) {
    sendJson(response, 400, { error: "SYNC_VERSION_INVALID" });
    return;
  }
  const body = await readBody(request, sync.maxBytes);
  if (body === undefined) {
    sendJson(response, 413, { error: "SYNC_TOO_LARGE" });
    return;
  }
  if (body.length === 0) {
    sendJson(response, 400, { error: "SYNC_EMPTY" });
    return;
  }
  const result = sync.store.put(id, Number(base), new Uint8Array(body), Date.now());
  if ("refuse" in result) {
    logger.info("sync refused", { code: result.refuse, record: id.slice(0, 8) });
    sendJson(response, SYNC_REFUSAL_STATUS[result.refuse], {
      error: result.refuse,
      ...("version" in result ? { version: result.version } : {}),
    });
    return;
  }
  logger.info("synced", { record: id.slice(0, 8), version: result.ok.version, bytes: body.length });
  sendJson(response, 200, { version: result.ok.version });
}

type Reply = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
};

// The response was already written as an answer stream.
type Sent = { readonly sent: true; readonly isServed: boolean };
const SERVED: Sent = { sent: true, isServed: true };
const INTERRUPTED: Sent = { sent: true, isServed: false };

const NDJSON_HEADERS = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "cache-control": "no-store",
};

const PAID_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Nothing more is charged: " +
  "send the same request again with the same payment.";
const FREE_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Your free try was not used: send the same request again.";
const CREDIT_UNAVAILABLE_MESSAGE =
  "We could not get an answer yet. Not charged: send the same request again.";

const unavailableReply = (message: string): Reply => ({
  status: 503,
  body: { error: "ANSWER_UNAVAILABLE", message },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

const moderationUnavailableReply: Reply = {
  status: 503,
  body: {
    error: "MODERATION_UNAVAILABLE",
    message: "We could not check this request yet. Not charged: send it again shortly.",
  },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
};

const alreadyServedReply: Reply = {
  status: 409,
  body: {
    error: "FREE_TRY_ALREADY_SERVED",
    message: "This free try was already answered. No second try was taken.",
  },
};

type AnswerStream = {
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
function openAnswerStream(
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
function answerFailed(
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

const waitReply = (code: WaitCode): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

// We cannot quote: nothing was refused about the request, so the client asks again shortly.
const rateReply = (code: "RATE_STALE" | "RATE_MISSING"): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

const quoteView = (quote: Quote) => ({
  model: quote.model,
  // An image has no output tokens, so a model capped at none is an image model.
  kind: quote.outputCapTokens === 0 ? "image" : "chat",
  // A video is sold on the image path; a client that knows videos shows it as one.
  ...(quote.videoSeconds === undefined ? {} : { media: "video", videoSeconds: quote.videoSeconds }),
  priceUsdMicros: String(quote.priceUsdMicros),
  priceShannons: String(quote.priceShannons),
  // An estimate of the reseller's routing fee, paid on top of the invoice by the payer's node.
  feeShannons: String(quote.feeShannons),
  totalShannons: String(quote.totalShannons),
  rate: String(quote.ckbRateMicroUsdCentsPerCkb),
  quotedAtMs: quote.issuedAtMs,
  validUntilMs: quote.validUntilMs,
});

function quotesReply(book: QuoteBook, model: string | null): Reply {
  const body = (quotes: readonly Quote[]) => ({
    simulated: book.isSimulated,
    quotes: quotes.map(quoteView),
  });
  if (model !== null && !book.has(model)) return { status: 404, body: { error: "MODEL_UNKNOWN" } };
  const listed = book.list();
  if ("refuse" in listed) return rateReply(listed.refuse);
  const shown = model === null ? listed.ok : listed.ok.filter((quote) => quote.model === model);
  return { status: 200, body: body(shown) };
}

const bodyRefusal = (code: BodyRefusalCode): Reply => ({ status: 400, body: { error: code } });

const SHARE_REFUSAL_STATUS: Readonly<Record<ShareRefusalCode, number>> = {
  SHARE_TOO_LARGE: 413,
  SHARE_RATE_LIMITED: 429,
  SHARE_STORE_FULL: 503,
};

// What moderation reads of a shared page: its visible text, without markup, scripts or styles.
export function visibleTextOf(html: string): string {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PROMPT_MAX_BYTES);
}

// A fixed label, so nobody takes a shared page for this site's own.
const SHARE_LABEL =
  '<div data-shared-app-label="" style="all:initial;position:fixed;left:8px;bottom:8px;z-index:2147483647;' +
  "padding:4px 10px;border-radius:999px;background:rgba(17,17,16,.82);color:#fff;" +
  'font:12px/1.4 system-ui,sans-serif">A user-made app, shared for a few days. Not PayAsYouAsk itself.</div>';

export function withShareLabel(html: string): string {
  const end = html.toLowerCase().lastIndexOf("</body>");
  return end === -1
    ? `${html}${SHARE_LABEL}`
    : `${html.slice(0, end)}${SHARE_LABEL}${html.slice(end)}`;
}

async function readBody(
  request: IncomingMessage,
  maxBytes: number = BODY_MAX_BYTES,
): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    sizeBytes += chunk.length;
    if (sizeBytes > maxBytes) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

const retryAfter = (resumesAtMs: number, nowMs: number): string =>
  String(Math.max(1, Math.ceil((resumesAtMs - nowMs) / 1000)));

const isCapRefusal = (code: string): code is CapRefusalCode =>
  code === "MODEL_CAP_REACHED" || code === "DAILY_CAP_REACHED" || code === "SERVICE_PAUSED";

const CAP_SUBJECT: Readonly<Record<CapRefusalCode, string>> = {
  MODEL_CAP_REACHED: "This model is paused for today.",
  DAILY_CAP_REACHED: "Service is paused for today.",
  SERVICE_PAUSED: "Service is paused for a few minutes while its AI provider is topped up.",
};

// A cap pauses a model or the whole service until the next UTC day, a pause until the next check;
// nothing was charged.
function capReply(code: CapRefusalCode, resumesAtMs: number, nowMs: number): Reply {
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
function unpaidReply(resumesAtMs: number, nowMs: number): Reply {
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

/**
 * A free try refused for a reason that paying solves (tries used up, or a model that is not free).
 * With `Pay-If-Not-Free: 1` the request goes on as a paid one; without it, it is refused and holds
 * nothing, so a client that only wanted a free try never takes a cap unit.
 */
type PayInstead = { readonly code: FreeTryRefusalCode; readonly resumesAtMs: number };

const PAY_HINT = "To pay for it instead, send it again with Pay-If-Not-Free: 1.";

function notFreeReply({ code, resumesAtMs }: PayInstead, nowMs: number): Reply {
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

const payInsteadHeaders = ({ code, resumesAtMs }: PayInstead): Record<string, string> => ({
  "x-free-try-refused": code,
  ...(code === "FREE_TRY_MODEL_ONLY" ? {} : { "x-free-tries-reset-at": isoOf(resumesAtMs) }),
});

// `busy`: no try was taken because the replay table is full; a client that will pay can still pay.
type FreeTryOutcome =
  Reply | Sent | { readonly payInstead: PayInstead } | { readonly busy: "REPLAY_TABLE_FULL" };

// A retry finds only whether the first was served: the answer itself is never kept.
const replayOf = (outcome: FreeTryOutcome): FreeTryOutcome => {
  if (!("sent" in outcome)) return outcome;
  return outcome.isServed ? alreadyServedReply : unavailableReply(FREE_UNAVAILABLE_MESSAGE);
};
type FreeTryReplay = { readonly bodyHash: string; readonly outcome: Promise<FreeTryOutcome> };

function challengeReply(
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

// A use is priced at its model's prompt cap, so a longer prompt is refused before anything is
// charged.
function parseChatRequest(
  body: Buffer,
  promptMaxBytesOf: (model: string) => number = () => PROMPT_MAX_BYTES,
): ChatRequest | "BODY_INVALID" | "PROMPT_TOO_LONG" {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    // Not JSON is a client error, answered as BODY_INVALID.
    return "BODY_INVALID";
  }
  if (typeof parsed !== "object" || parsed === null) return "BODY_INVALID";
  const { model, prompt } = parsed as Record<string, unknown>;
  if (typeof model !== "string" || typeof prompt !== "string") return "BODY_INVALID";
  return isPromptWithinCap(prompt, promptMaxBytesOf(model)) ? { model, prompt } : "PROMPT_TOO_LONG";
}

/** The image's shape, if the body names one; part of the body, so bound to its request hash. */
function aspectRatioOf(body: Buffer): ImageAspectRatio | undefined | "BODY_INVALID" {
  const parsed: unknown = JSON.parse(body.toString("utf8"));
  const value =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>).aspectRatio
      : undefined;
  if (value === undefined) return undefined;
  return isImageAspectRatio(value) ? value : "BODY_INVALID";
}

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

const heldByHeaders = (chargedUsdMicros: bigint): Record<string, string> => ({
  "x-credit-held-by": CREDIT_HELD_BY,
  "x-credit-charged-usd-micros": String(chargedUsdMicros),
});

const creditWaitReply = (code: CreditWaitCode): Reply => ({
  status: 503,
  body: { error: code },
  headers: { "retry-after": String(RETRY_AFTER_SEC) },
});

function creditRefusalReply(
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

const creditKeyOf = (authorization: string | undefined): string | undefined =>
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

function parseTopUpBody(body: Buffer): TopUpBody | TopUpBodyRefusal {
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

export function createServiceServer(options: ServiceServerOptions): Server {
  const healthProbeTimeoutMs = options.healthProbeTimeoutMs ?? DEFAULT_HEALTH_PROBE_TIMEOUT_MS;
  const { gate, serveUse, freeTries, operator } = options;
  const now = options.now ?? ((): number => Date.now());

  const freeTryReplays = createPendingChallenges<FreeTryReplay>({
    maxEntries: MAX_FREE_TRY_REPLAYS,
  });

  // The caller's address, the key for the unpaid-challenge limit. Behind a trusted proxy, the last
  // value of its header: earlier values come from the client and could be anything.
  let hasWarnedHeaderMissing = false;
  let hasWarnedLocalPeer = false;
  let hasWarnedHeaderNotAddress = false;
  const clientOf = (request: IncomingMessage, logger: Logger): string | undefined => {
    const name = options.clientAddressHeader;
    const raw = name === undefined ? undefined : request.headers[name];
    const header = Array.isArray(raw) ? raw.at(-1) : raw;
    const forwarded = header?.split(",").at(-1)?.trim();
    if (forwarded !== undefined && forwarded !== "") {
      const { key, isAddress } = clientKeyFromHeader(forwarded);
      // Still counted under the value given; every caller with that value shares one limit.
      if (!isAddress && !hasWarnedHeaderNotAddress) {
        hasWarnedHeaderNotAddress = true;
        logger.warn(
          "client address header holds no IP address; callers sharing its value share one limit",
          {
            header: name,
          },
        );
      }
      return key;
    }
    // Configured but absent: the proxy did not set it, so every such caller shares its address.
    if (name !== undefined && !hasWarnedHeaderMissing) {
      hasWarnedHeaderMissing = true;
      logger.warn("client address header missing; using the connection's address", {
        header: name,
      });
    }
    const address = request.socket.remoteAddress;
    if (address === undefined) return undefined;
    // No header set and the peer is local: most likely a proxy, so every caller shares one limit.
    if (name === undefined && !hasWarnedLocalPeer && isLocalAddress(address)) {
      hasWarnedLocalPeer = true;
      logger.warn(
        "requests come from a local address and CLIENT_ADDRESS_HEADER is not set; " +
          "behind a proxy every caller shares one unpaid-challenge limit",
      );
    }
    return clientKeyOf(address);
  };

  // Takes one free try and serves it. A refusal that paying solves comes back as `payInstead`.
  const freeTry = async (
    free: NonNullable<ServiceServerOptions["freeTries"]>,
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
  const freeTryOnce = (
    free: NonNullable<ServiceServerOptions["freeTries"]>,
    deviceId: string,
    chatRequest: ChatRequest,
    request: {
      readonly bodyHash: string;
      readonly idempotencyKey: string | undefined;
      readonly shouldKeepNotFree: boolean;
    },
    response: ServerResponse,
    logger: Logger,
  ): Promise<FreeTryOutcome> => {
    if (!DEVICE_ID_PATTERN.test(deviceId)) {
      return Promise.resolve(bodyRefusal("FREE_TRY_DEVICE_INVALID"));
    }
    const deviceHash = hashDevice(free.deviceKey, deviceId);
    const { bodyHash, idempotencyKey, shouldKeepNotFree } = request;
    if (idempotencyKey === undefined) {
      return freeTry(free, deviceHash, chatRequest, response, logger);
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
    freeTry(free, deviceHash, chatRequest, response, logger).then(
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

  const operatorReply = (request: IncomingMessage, query: string): Reply => {
    const header = request.headers.authorization ?? "";
    const given = createHash("sha256").update(header).digest();
    const expected = createHash("sha256")
      .update(`Bearer ${operator?.token ?? ""}`)
      .digest();
    if (!timingSafeEqual(given, expected)) {
      return { status: 401, body: { error: "OPERATOR_TOKEN_INVALID" } };
    }
    const rawDays = new URLSearchParams(query).get("days");
    const days =
      rawDays === null ? OPERATOR_DAYS.fallback : /^\d{1,2}$/.test(rawDays) ? Number(rawDays) : 0;
    if (days < OPERATOR_DAYS.min || days > OPERATOR_DAYS.max) {
      return { status: 400, body: { error: "DAYS_INVALID" } };
    }
    return { status: 200, body: operator?.view(now(), days) };
  };

  const creditView = (credit: CreditOptions, request: IncomingMessage): Reply => {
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

  const issueTopUp = async (
    credit: CreditOptions,
    request: IncomingMessage,
    logger: Logger,
  ): Promise<Reply> => {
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

  const confirmTopUp = async (
    credit: CreditOptions,
    paymentHashHex: string,
    logger: Logger,
  ): Promise<Reply> => {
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

  // Before any invoice, hold, free try or credit: a refused or unchecked prompt is never charged.
  const screenPrompt = async (prompt: string, logger: Logger): Promise<Reply | undefined> => {
    if (options.moderation === undefined) return undefined;
    let verdict;
    try {
      verdict = await options.moderation(prompt);
    } catch (error) {
      if (!(error instanceof ModerationUnavailableError)) throw error;
      logger.warn("moderation unavailable", { error });
      return moderationUnavailableReply;
    }
    if ("allow" in verdict) return undefined;
    const { refuse, category } = verdict;
    logger.info("prompt refused", { code: refuse, category });
    return {
      status: 422,
      body: {
        error: refuse,
        category,
        message: `This request was refused by moderation (${category}). Not charged.`,
      },
    };
  };

  const creditChat = async (
    credit: CreditOptions,
    creditKey: string,
    chatRequest: ChatRequest,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply | Sent> => {
    const client = clientOf(request, logger);
    let stream: AnswerStream | undefined;
    let result;
    try {
      result = await credit.chat.spend(
        { creditKey, model: chatRequest.model, ...(client === undefined ? {} : { client }) },
        async (use) => {
          // Only the price goes out with the first delta: the charge is known after the answer.
          stream = openAnswerStream(
            response,
            {
              "x-credit-held-by": CREDIT_HELD_BY,
              "x-credit-price-usd-micros": String(use.priceUsdMicros),
            },
            { notCharged: true },
          );
          const answer = await credit.serveChat(
            { model: use.model, prompt: chatRequest.prompt, outputCapTokens: use.outputCapTokens },
            stream.sink,
            stream.signal,
          );
          return { charge: answer };
        },
      );
    } catch (error) {
      // The spender has released the credit: a failed or interrupted use is never charged.
      if (stream === undefined) throw error;
      return answerFailed(error, stream, logger, CREDIT_UNAVAILABLE_MESSAGE);
    }
    if ("refuse" in result) {
      logger.info("credit use refused", { code: result.refuse });
      return creditRefusalReply(result, now());
    }
    const chargedUsdMicros = String(result.chargedUsdMicros);
    stream?.finish(result.use.model, result.ok, { chargedUsdMicros, heldBy: CREDIT_HELD_BY });
    logger.info("credit use served", {
      account: result.use.accountId.slice(0, 12),
      chargedUsdMicros,
    });
    return SERVED;
  };

  const creditImage = async (
    images: NonNullable<CreditOptions["images"]>,
    creditKey: string,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply | Sent> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const imageRequest = parseChatRequest(body);
    if (typeof imageRequest === "string") return bodyRefusal(imageRequest);
    const aspectRatio = aspectRatioOf(body);
    if (aspectRatio === "BODY_INVALID") return bodyRefusal(aspectRatio);
    const refused = await screenPrompt(imageRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const client = clientOf(request, logger);
    const controller = new AbortController();
    response.on("close", () => {
      if (!response.writableFinished) controller.abort();
    });
    const timer = setTimeout(() => {
      controller.abort();
    }, images.timeoutMs);
    let result;
    try {
      result = await images.spender.spend<
        { readonly ok: GeneratedImage; readonly simulated?: true } | { readonly refuse: string }
      >(
        { creditKey, model: imageRequest.model, ...(client === undefined ? {} : { client }) },
        async (use) => {
          const generated = await images.generate(
            {
              model: use.model,
              prompt: imageRequest.prompt,
              ...(aspectRatio === undefined ? {} : { aspectRatio }),
            },
            controller.signal,
          );
          // The caller left or the time ran out: an image nobody receives is not charged.
          controller.signal.throwIfAborted();
          return "refuse" in generated ? { release: generated } : { charge: generated };
        },
      );
    } catch (error) {
      // Converted to an outcome: generation failed or stopped, and the spender charged nothing.
      logger.warn("credit image not delivered", { error });
      return {
        status: 503,
        body: {
          error: "IMAGE_NOT_DELIVERED",
          message: "We could not make the image. Not charged: send the same request again.",
        },
        headers: { "retry-after": String(RETRY_AFTER_SEC) },
      };
    } finally {
      clearTimeout(timer);
    }
    if ("refuse" in result) {
      logger.info("credit use refused", { code: result.refuse });
      return creditRefusalReply(result, now());
    }
    const generated = result.ok;
    if ("refuse" in generated) {
      return {
        status: 422,
        body: { error: generated.refuse, message: "This prompt was refused. Not charged." },
      };
    }
    logger.info("credit image delivered", {
      account: result.use.accountId.slice(0, 12),
      chargedUsdMicros: String(result.chargedUsdMicros),
    });
    response.writeHead(200, {
      "content-type": generated.ok.mimeType,
      "cache-control": "no-store",
      ...heldByHeaders(result.chargedUsdMicros),
      ...(generated.simulated === true ? { "x-simulated": "true" } : {}),
    });
    response.end(generated.ok.bytes);
    return SERVED;
  };

  const createShare = async (
    shares: ShareStore,
    request: IncomingMessage,
    logger: Logger,
  ): Promise<Reply> => {
    const body = await readBody(request, SHARE_BODY_MAX_BYTES);
    if (body === undefined) return { status: 413, body: { error: "SHARE_TOO_LARGE" } };
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      // Not JSON is a client error, answered as BODY_INVALID.
      return bodyRefusal("BODY_INVALID");
    }
    const html =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>).html
        : undefined;
    if (typeof html !== "string" || html.trim() === "") return bodyRefusal("BODY_INVALID");
    const text = visibleTextOf(html);
    const refused = text === "" ? undefined : await screenPrompt(text, logger);
    if (refused !== undefined) return refused;
    const result = shares.put(html, clientOf(request, logger));
    if ("refuse" in result) {
      logger.info("share refused", { code: result.refuse });
      return { status: SHARE_REFUSAL_STATUS[result.refuse], body: { error: result.refuse } };
    }
    logger.info("app shared", { shareId: result.ok.id });
    return { status: 201, body: result.ok };
  };

  const serveShare = (shares: ShareStore, response: ServerResponse, id: string): void => {
    const share = SHARE_ID_PATTERN.test(id) ? shares.get(id) : undefined;
    if (share === undefined) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("This shared app has expired or never existed.");
      return;
    }
    response.writeHead(200, SHARE_HEADERS);
    response.end(withShareLabel(share.html));
  };

  const chat = async (
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply | Sent> => {
    const body = await readBody(request, CHAT_BODY_MAX_BYTES);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const parsed = parseChatRequest(body, options.promptMaxBytesOf);
    if (typeof parsed === "string") return bodyRefusal(parsed);
    const { authorization } = request.headers;
    const chatRequest = {
      ...parsed,
      model: options.resolveModel?.(parsed.model, parsed.prompt) ?? parsed.model,
    };
    const creditKey = creditKeyOf(authorization);
    if (creditKey !== undefined && options.credit !== undefined) {
      const refused = await screenPrompt(chatRequest.prompt, logger);
      if (refused !== undefined) return refused;
      return creditChat(options.credit, creditKey, chatRequest, request, response, logger);
    }
    if (authorization !== undefined) {
      const stream = openAnswerStream(response, {});
      let paidLogger = logger;
      let result: AuthorizeResult<void>;
      try {
        result = await gate.authorize(
          { authorization, model: chatRequest.model },
          async (grant) => {
            paidLogger = logger.child({
              paymentHash: Buffer.from(grant.paymentHash).toString("hex"),
            });
            const answer = await serveUse(grant, chatRequest, stream.sink, stream.signal);
            stream.finish(grant.model, answer);
          },
        );
      } catch (error) {
        // The gate has released the token: the same Authorization is served on a retry.
        return answerFailed(error, stream, paidLogger, PAID_UNAVAILABLE_MESSAGE);
      }
      if ("wait" in result) return waitReply(result.wait);
      if ("refuse" in result) {
        logger.info("payment refused", { code: result.refuse });
        return { status: 401, body: { error: result.refuse } };
      }
      paidLogger.info("use served");
      return SERVED;
    }

    // Without Authorization: a free try, or a new paid challenge.
    const keyHeader = request.headers["idempotency-key"];
    const idempotencyKey = keyHeader === undefined ? undefined : String(keyHeader);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    // A paid token's prompt was checked here, when its challenge was issued, and is not again.
    const refused = await screenPrompt(chatRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const bodyHash = createHash("sha256").update(body).digest("hex");
    const deviceId = request.headers["free-try-device"];
    let notFree: Record<string, string> = {};
    if (deviceId !== undefined && freeTries !== undefined) {
      const isWillingToPay = request.headers["pay-if-not-free"] === "1";
      const outcome = await freeTryOnce(
        freeTries,
        String(deviceId),
        chatRequest,
        { bodyHash, idempotencyKey, shouldKeepNotFree: isWillingToPay },
        response,
        logger,
      );
      if ("busy" in outcome) {
        // No try could be taken safely. A client that will pay gets its paid challenge anyway.
        if (!isWillingToPay) return waitReply("SERVICE_BUSY");
      } else if ("payInstead" in outcome) {
        // Not free. Only a client that said it will pay gets a paid challenge; it holds a cap unit.
        if (!isWillingToPay) return notFreeReply(outcome.payInstead, now());
        notFree = payInsteadHeaders(outcome.payInstead);
      } else {
        return outcome;
      }
    }

    const client = clientOf(request, logger);
    const result = await gate.challenge({
      model: chatRequest.model,
      bodyHash,
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    const reply = challengeReply(result, logger, false, now());
    return { ...reply, headers: { ...reply.headers, ...notFree } };
  };

  const createImage = async (
    images: ImageJobs,
    request: IncomingMessage,
    logger: Logger,
  ): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const imageRequest = parseChatRequest(body);
    if (typeof imageRequest === "string") return bodyRefusal(imageRequest);
    const aspectRatio = aspectRatioOf(body);
    if (aspectRatio === "BODY_INVALID") return bodyRefusal(aspectRatio);
    const header = request.headers["idempotency-key"];
    const idempotencyKey = header === undefined ? undefined : String(header);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const refused = await screenPrompt(imageRequest.prompt, logger);
    if (refused !== undefined) return refused;
    const client = clientOf(request, logger);
    const result = await images.challenge({
      ...imageRequest,
      ...(aspectRatio === undefined ? {} : { aspectRatio }),
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    return challengeReply(result, logger, true, now());
  };

  const sendImage = (
    images: ImageJobs,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
    paymentHashHex: string,
  ): void => {
    const result = images.content(request.headers.authorization ?? "", paymentHashHex);
    if ("refuse" in result) {
      logger.info("image refused", { paymentHash: paymentHashHex, code: result.refuse });
      sendJson(response, IMAGE_CONTENT_STATUS[result.refuse], { error: result.refuse });
      return;
    }
    response.writeHead(200, {
      "content-type": result.ok.mimeType,
      "cache-control": "no-store",
      ...(result.simulated === true ? { "x-simulated": "true" } : {}),
    });
    response.end(result.ok.bytes);
  };

  const toolsList = (tools: ToolsOptions): Reply => {
    const listed = tools.book.list();
    if ("refuse" in listed) return rateReply(listed.refuse);
    const quoteOf = new Map(listed.ok.map((quote) => [quote.model, quote]));
    return {
      status: 200,
      body: {
        simulated: tools.book.isSimulated,
        tools: tools.list.flatMap((tool) => {
          const quote = quoteOf.get(tool.name);
          if (quote === undefined) return [];
          // `model` is the name the payment token is bound to, as in a chat quote.
          return [
            {
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema,
              ...quoteView(quote),
              kind: "tool",
            },
          ];
        }),
      },
    };
  };

  const callTool = async (
    tools: ToolsOptions,
    name: string,
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<Reply> => {
    const tool = tools.list.find((candidate) => candidate.name === name);
    if (tool === undefined || !tools.book.has(name)) {
      return { status: 404, body: { error: "TOOL_UNKNOWN" } };
    }
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    let input: unknown;
    try {
      input = body.length === 0 ? {} : JSON.parse(body.toString("utf8"));
    } catch {
      // Not JSON is a client error, answered as BODY_INVALID.
      return bodyRefusal("BODY_INVALID");
    }
    const { authorization } = request.headers;
    // Before any invoice: a refused input is never charged.
    const prepared = await tool.prepare(input, authorization === undefined ? "quote" : "paid");
    if ("refuse" in prepared) {
      logger.info("tool input refused", { tool: name, code: prepared.refuse });
      return { status: 400, body: { error: prepared.refuse, message: prepared.message } };
    }
    if (authorization !== undefined) {
      const controller = new AbortController();
      response.on("close", () => {
        if (!response.writableFinished) controller.abort();
      });
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(tools.runTimeoutMs ?? DEFAULT_TOOL_RUN_TIMEOUT_MS),
      ]);
      let result: AuthorizeResult<ToolOutput>;
      try {
        result = await tools.gate.authorize({ authorization, model: name }, () =>
          prepared.ok.run(signal),
        );
      } catch (error) {
        // The gate has released the token: the same Authorization is served on a retry.
        logger.warn("tool call not served", { tool: name, error });
        return {
          status: 503,
          body: { error: "TOOL_UNAVAILABLE", message: TOOL_UNAVAILABLE_MESSAGE },
          headers: { "retry-after": String(RETRY_AFTER_SEC) },
        };
      }
      if ("wait" in result) return waitReply(result.wait);
      if ("refuse" in result) {
        logger.info("payment refused", { tool: name, code: result.refuse });
        return { status: 401, body: { error: result.refuse } };
      }
      const paymentHash = Buffer.from(result.grant.paymentHash).toString("hex");
      logger.info("tool call served", { tool: name, paymentHash });
      return { status: 200, body: { tool: name, paymentHash, output: result.ok } };
    }
    const keyHeader = request.headers["idempotency-key"];
    const idempotencyKey = keyHeader === undefined ? undefined : String(keyHeader);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const client = clientOf(request, logger);
    const result = await tools.gate.challenge({
      model: name,
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(client === undefined ? {} : { client }),
    });
    return challengeReply(result, logger, false, now());
  };

  const creditRoute = async (
    credit: CreditOptions,
    request: IncomingMessage,
    path: string,
    logger: Logger,
  ): Promise<Reply | undefined> => {
    if (request.method === "GET" && path === "/v1/credit") return creditView(credit, request);
    if (request.method !== "POST") return undefined;
    if (path === "/v1/credit/topups") return issueTopUp(credit, request, logger);
    const confirmHash = CONFIRM_PATH_PATTERN.exec(path)?.[1];
    return confirmHash === undefined ? undefined : confirmTopUp(credit, confirmHash, logger);
  };

  const send = (response: ServerResponse, reply: Reply): void => {
    for (const [name, value] of Object.entries(reply.headers ?? {})) {
      response.setHeader(name, value);
    }
    sendJson(response, reply.status, reply.body);
  };

  const route = async (
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<void> => {
    const [path = "/", query = ""] = (request.url ?? "/").split("?");
    const { images, quotes } = options;
    if (quotes !== undefined && request.method === "GET" && path === "/v1/quotes") {
      const reply = quotesReply(quotes, new URLSearchParams(query).get("model"));
      for (const [name, value] of Object.entries(reply.headers ?? {})) {
        response.setHeader(name, value);
      }
      sendJson(response, reply.status, reply.body);
      return;
    }
    if (options.channelRoutes !== undefined && request.method === "GET" && path === "/v1/routes") {
      const result = await options.channelRoutes();
      if ("wait" in result) response.setHeader("retry-after", String(RETRY_AFTER_SEC));
      const body = "ok" in result ? { routes: result.ok } : { error: result.wait };
      sendJson(response, "ok" in result ? 200 : 503, body);
      return;
    }
    if (operator !== undefined && request.method === "GET" && path === "/operator/spending") {
      const reply = operatorReply(request, query);
      sendJson(response, reply.status, reply.body);
      return;
    }
    if (request.method === "GET" && path === "/health") {
      const node = await probeWithin(options.probeNode, healthProbeTimeoutMs);
      sendJson(response, node === "reachable" ? 200 : 503, { service: "ok", node });
      return;
    }
    const { sync } = options;
    if (sync !== undefined && path === "/v1/sync") {
      if (request.method === "GET" || request.method === "PUT") {
        await syncRoute(sync, request, response, logger);
        return;
      }
    }
    const { shares } = options;
    if (shares !== undefined && request.method === "POST" && path === "/v1/shares") {
      send(response, await createShare(shares, request, logger));
      return;
    }
    const sharePath = SHARE_PATH_PATTERN.exec(path);
    if (shares !== undefined && request.method === "GET" && sharePath?.[1] !== undefined) {
      serveShare(shares, response, sharePath[1]);
      return;
    }
    const imagePath = IMAGE_PATH_PATTERN.exec(path);
    if (images !== undefined && request.method === "GET" && imagePath?.[1] !== undefined) {
      if (imagePath[2] !== undefined) {
        sendImage(images, request, response, logger, imagePath[1]);
        return;
      }
      const view = images.status(imagePath[1]);
      sendJson(response, view === undefined ? 404 : 200, view ?? { error: "JOB_UNKNOWN" });
      return;
    }
    const { tools } = options;
    if (tools !== undefined && request.method === "GET" && path === "/v1/tools") {
      send(response, toolsList(tools));
      return;
    }
    const toolName = TOOL_PATH_PATTERN.exec(path)?.[1];
    if (tools !== undefined && request.method === "POST" && toolName !== undefined) {
      send(response, await callTool(tools, toolName, request, response, logger));
      return;
    }
    const { credit } = options;
    if (credit !== undefined) {
      const reply = await creditRoute(credit, request, path, logger);
      if (reply !== undefined) {
        send(response, reply);
        return;
      }
    }
    const creditKey = creditKeyOf(request.headers.authorization);
    const creditImages = credit?.images;
    const isCreditImage = request.method === "POST" && path === "/v1/images";
    if (isCreditImage && creditImages !== undefined && creditKey !== undefined) {
      const reply = await creditImage(creditImages, creditKey, request, response, logger);
      if (!("sent" in reply)) send(response, reply);
      return;
    }
    const isImage = images !== undefined && path === "/v1/images";
    if (request.method === "POST" && (path === "/v1/chat" || isImage)) {
      const reply = isImage
        ? await createImage(images, request, logger)
        : await chat(request, response, logger);
      if ("sent" in reply) return;
      for (const [name, value] of Object.entries(reply.headers ?? {})) {
        response.setHeader(name, value);
      }
      sendJson(response, reply.status, reply.body);
      return;
    }
    sendJson(response, 404, { error: "not found" });
  };

  return createServer((request, response) => {
    const startedAt = performance.now();
    // Generated here, never taken from the request: an incoming id is untrusted input.
    const requestId = randomUUID();
    const logger = options.logger.child({ requestId });
    response.setHeader("x-request-id", requestId);
    // Image bytes carry the generator's MIME type: a browser must not sniff them into HTML.
    response.setHeader("x-content-type-options", "nosniff");
    response.on("finish", () => {
      logger.info("request", {
        method: request.method,
        path: (request.url ?? "/").split("?")[0],
        status: response.statusCode,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });
    route(request, response, logger).catch((error: unknown) => {
      logger.error("request failed", { error });
      if (!response.headersSent) sendJson(response, 500, { error: "internal error" });
      else response.destroy();
    });
  });
}

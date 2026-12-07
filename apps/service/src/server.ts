import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { formatL402Challenge, type L402Grant } from "@payasyouask/core";
import type { ImageContentRefusal, ImageJobs } from "#src/image-jobs.ts";
import type { ChallengeResult, L402Gate, WaitCode } from "#src/l402-gate.ts";
import type { Logger } from "#src/logger.ts";
import type { QuoteBook } from "#src/quote-book.ts";
import type { Quote } from "#src/quote.ts";
import type { NodeProbe, NodeReachability } from "#src/node-probe.ts";
import { hashDevice, type UsageLedger } from "#src/usage-ledger.ts";

export type ChatRequest = { readonly model: string; readonly prompt: string };
export type ServeUse = (grant: L402Grant, request: ChatRequest) => Promise<unknown>;

export type ServiceServerOptions = {
  readonly logger: Logger;
  readonly probeNode: NodeProbe;
  readonly gate: L402Gate;
  readonly serveUse: ServeUse;
  readonly images?: ImageJobs;
  /** Every model that can be quoted, for `GET /v1/quotes`. */
  readonly quotes?: QuoteBook;
  /** Without it, `Free-Try-Device` is ignored and every chat request is paid. */
  readonly freeTries?: {
    readonly ledger: Pick<UsageLedger, "takeFreeTry" | "refundFreeTry" | "limits">;
    readonly deviceKey: Uint8Array;
    readonly serve: (request: ChatRequest) => Promise<unknown>;
  };
  /** Without it, `/operator/spending` does not exist. */
  readonly operator?: {
    readonly token: string;
    readonly view: (nowMs: number, days: number) => unknown;
  };
  readonly now?: () => number;
  readonly healthProbeTimeoutMs?: number;
};

const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3000;
const CHAT_BODY_MAX_BYTES = 16 * 1024;
const RETRY_AFTER_SEC = 2;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;
const OPERATOR_DAYS = { min: 1, max: 31, fallback: 7 };
const IMAGE_PATH_PATTERN = /^\/v1\/images\/(?:0x)?([0-9a-f]{64})(\/content)?$/;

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
  "BODY_TOO_LARGE" | "BODY_INVALID" | "IDEMPOTENCY_KEY_INVALID" | "FREE_TRY_DEVICE_INVALID";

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

type Reply = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
};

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
  priceUsdCents: String(quote.priceUsdCents),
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
  if (model === null) {
    const listed = book.list();
    return "refuse" in listed ? rateReply(listed.refuse) : { status: 200, body: body(listed.ok) };
  }
  const quoted = book.quote(model);
  if ("ok" in quoted) return { status: 200, body: body([quoted.ok]) };
  return quoted.refuse === "MODEL_UNKNOWN"
    ? { status: 404, body: { error: "MODEL_UNKNOWN" } }
    : rateReply(quoted.refuse);
}

const bodyRefusal = (code: BodyRefusalCode): Reply => ({ status: 400, body: { error: code } });

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    sizeBytes += chunk.length;
    if (sizeBytes > CHAT_BODY_MAX_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const isoOf = (ms: number): string => new Date(ms).toISOString();

// A cap pauses a model or the whole service until the next UTC day; nothing was charged.
function capReply(
  code: "MODEL_CAP_REACHED" | "DAILY_CAP_REACHED",
  resumesAtMs: number,
  nowMs: number,
): Reply {
  const resumesAt = isoOf(resumesAtMs);
  const subject = code === "MODEL_CAP_REACHED" ? "This model is paused" : "Service is paused";
  return {
    status: 503,
    body: {
      error: code,
      message: `${subject} for today. Service resumes at ${resumesAt}. Nothing was charged.`,
      resumesAt,
    },
    headers: { "retry-after": String(Math.max(1, Math.ceil((resumesAtMs - nowMs) / 1000))) },
  };
}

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
    if (result.refuse === "MODEL_CAP_REACHED" || result.refuse === "DAILY_CAP_REACHED") {
      return capReply(result.refuse, result.resumesAtMs ?? nowMs, nowMs);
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
    headers: { "www-authenticate": formatL402Challenge({ token, invoice: invoiceAddress }) },
  };
}

function parseChatRequest(body: Buffer): ChatRequest | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    // Not JSON is a client error, answered as BODY_INVALID.
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const { model, prompt } = parsed as Record<string, unknown>;
  return typeof model === "string" && typeof prompt === "string" ? { model, prompt } : undefined;
}

export function createServiceServer(options: ServiceServerOptions): Server {
  const healthProbeTimeoutMs = options.healthProbeTimeoutMs ?? DEFAULT_HEALTH_PROBE_TIMEOUT_MS;
  const { gate, serveUse, freeTries, operator } = options;
  const now = options.now ?? ((): number => Date.now());

  const freeTry = async (
    free: NonNullable<ServiceServerOptions["freeTries"]>,
    deviceId: string,
    chatRequest: ChatRequest,
    logger: Logger,
  ): Promise<Reply> => {
    if (!DEVICE_ID_PATTERN.test(deviceId)) return bodyRefusal("FREE_TRY_DEVICE_INVALID");
    const nowMs = now();
    const deviceHash = hashDevice(free.deviceKey, deviceId);
    const taken = free.ledger.takeFreeTry(deviceHash, chatRequest.model, nowMs);
    if ("wait" in taken) return waitReply(taken.wait);
    if ("refuse" in taken) {
      const { refuse, resumesAtMs } = taken;
      logger.info("free try refused", { code: refuse });
      if (refuse === "MODEL_CAP_REACHED" || refuse === "DAILY_CAP_REACHED") {
        return capReply(refuse, resumesAtMs, nowMs);
      }
      const resumesAt = isoOf(resumesAtMs);
      if (refuse === "FREE_TRY_MODEL_ONLY") {
        return {
          status: 400,
          body: {
            error: refuse,
            message: "Free tries are for the low-cost model only. Nothing was charged.",
          },
        };
      }
      const used =
        refuse === "FREE_TRIES_EXHAUSTED"
          ? `You have used your ${String(free.ledger.limits.freeTriesPerDevicePerDay)} free tries for today.`
          : "Free tries are used up for today.";
      return {
        status: 429,
        body: {
          error: refuse,
          message: `${used} They reset at ${resumesAt}. Nothing was charged. You can pay for a message instead.`,
          resumesAt,
        },
        headers: { "retry-after": String(Math.max(1, Math.ceil((resumesAtMs - nowMs) / 1000))) },
      };
    }
    try {
      const served = await free.serve(chatRequest);
      logger.info("free try served", { remaining: taken.ok.remaining });
      return {
        status: 200,
        body: served,
        headers: { "x-free-tries-remaining": String(taken.ok.remaining) },
      };
    } catch (error) {
      // Nothing was delivered, so the try is given back before the error surfaces.
      free.ledger.refundFreeTry(deviceHash, chatRequest.model, nowMs);
      throw error;
    }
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

  const chat = async (request: IncomingMessage, logger: Logger): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const chatRequest = parseChatRequest(body);
    if (chatRequest === undefined) return bodyRefusal("BODY_INVALID");
    const { authorization } = request.headers;
    const deviceId = request.headers["free-try-device"];
    if (authorization === undefined && deviceId !== undefined && freeTries !== undefined) {
      return freeTry(freeTries, String(deviceId), chatRequest, logger);
    }

    if (authorization !== undefined) {
      const result = await gate.authorize({ authorization, model: chatRequest.model }, (grant) =>
        serveUse(grant, chatRequest),
      );
      if ("wait" in result) return waitReply(result.wait);
      if ("refuse" in result) {
        logger.info("payment refused", { code: result.refuse });
        return { status: 401, body: { error: result.refuse } };
      }
      logger.info("use served", {
        paymentHash: Buffer.from(result.grant.paymentHash).toString("hex"),
      });
      return { status: 200, body: result.ok };
    }

    const idempotencyKey = request.headers["idempotency-key"];
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(String(idempotencyKey))) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const result = await gate.challenge({
      model: chatRequest.model,
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey: String(idempotencyKey) }),
    });
    return challengeReply(result, logger, false, now());
  };

  const createImage = async (
    images: ImageJobs,
    request: IncomingMessage,
    logger: Logger,
  ): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const imageRequest = parseChatRequest(body);
    if (imageRequest === undefined) return bodyRefusal("BODY_INVALID");
    const header = request.headers["idempotency-key"];
    const idempotencyKey = header === undefined ? undefined : String(header);
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
      return bodyRefusal("IDEMPOTENCY_KEY_INVALID");
    }
    const result = await images.challenge({
      ...imageRequest,
      bodyHash: createHash("sha256").update(body).digest("hex"),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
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
    const isImage = images !== undefined && path === "/v1/images";
    if (request.method === "POST" && (path === "/v1/chat" || isImage)) {
      const reply = isImage
        ? await createImage(images, request, logger)
        : await chat(request, logger);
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

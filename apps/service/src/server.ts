import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { formatL402Challenge, type L402Grant } from "@payasyouask/core";
import type { L402Gate, WaitCode } from "#src/l402-gate.ts";
import type { Logger } from "#src/logger.ts";
import type { NodeProbe, NodeReachability } from "#src/node-probe.ts";

export type ChatRequest = { readonly model: string; readonly prompt: string };
export type ServeUse = (grant: L402Grant, request: ChatRequest) => Promise<unknown>;

export type ServiceServerOptions = {
  readonly logger: Logger;
  readonly probeNode: NodeProbe;
  readonly gate: L402Gate;
  readonly serveUse: ServeUse;
  readonly healthProbeTimeoutMs?: number;
};

const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3000;
const CHAT_BODY_MAX_BYTES = 16 * 1024;
const RETRY_AFTER_SEC = 2;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

type BodyRefusalCode = "BODY_TOO_LARGE" | "BODY_INVALID" | "IDEMPOTENCY_KEY_INVALID";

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
  const { gate, serveUse } = options;

  const chat = async (request: IncomingMessage, logger: Logger): Promise<Reply> => {
    const body = await readBody(request);
    if (body === undefined) return bodyRefusal("BODY_TOO_LARGE");
    const chatRequest = parseChatRequest(body);
    if (chatRequest === undefined) return bodyRefusal("BODY_INVALID");
    const { authorization } = request.headers;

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
    if ("wait" in result) return waitReply(result.wait);
    if ("refuse" in result) return { status: 400, body: { error: result.refuse } };
    const { token, invoiceAddress, paymentHashHex, priceShannons } = result.ok;
    logger.info("payment required", { paymentHash: paymentHashHex.slice(2) });
    return {
      status: 402,
      body: { error: "PAYMENT_REQUIRED", priceShannons: String(priceShannons) },
      headers: { "www-authenticate": formatL402Challenge({ token, invoice: invoiceAddress }) },
    };
  };

  const route = async (
    request: IncomingMessage,
    response: ServerResponse,
    logger: Logger,
  ): Promise<void> => {
    const path = (request.url ?? "/").split("?")[0];
    if (request.method === "GET" && path === "/health") {
      const node = await probeWithin(options.probeNode, healthProbeTimeoutMs);
      sendJson(response, node === "reachable" ? 200 : 503, { service: "ok", node });
      return;
    }
    if (request.method === "POST" && path === "/v1/chat") {
      const reply = await chat(request, logger);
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

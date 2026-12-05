import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { afterEach, describe, expect, it } from "vitest";
import { loadServiceConfig } from "#src/config.ts";
import type { InvoiceNode } from "#src/invoice-node.ts";
import { createL402Gate, type L402Gate } from "#src/l402-gate.ts";
import { createLogger, type Logger } from "#src/logger.ts";
import { createNodeInfoProbe, type NodeProbe } from "#src/node-probe.ts";
import { PLACEHOLDER_QUOTE_TABLE } from "#src/quote.ts";
import { createServiceServer, type ServeUse } from "#src/server.ts";
import { createMemoryUsedTokenStore } from "#src/used-tokens.ts";

const TEST_ROOT_KEY_HEX = "cd".repeat(32);
const TEST_RPC_TOKEN = "test-rpc-token-for-server";
const TEST_PROVIDER_API_KEY = "test-provider-api-key-for-server";

const servers: Server[] = [];

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${String(port)}`;
}

async function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
}

async function startFakeNode(): Promise<{ readonly url: string; readonly server: Server }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { version: "0.10.1" } }));
  });
  return { url: await listen(server), server };
}

function captureLogger(secrets: readonly string[] = []): {
  readonly lines: string[];
  readonly logger: Logger;
} {
  const lines: string[] = [];
  return { lines, logger: createLogger({ secrets, write: (line) => lines.push(line) }) };
}

// Fake InvoiceNode: Open on creation, payment hash = sha256(preimage), as for a sha256 invoice in
// the recorded fnn 0.10.1 fixtures (NEW_INVOICE_SHA256, GET_INVOICE_OPEN).
function fakeInvoiceNode() {
  const preimages = new Map<string, Uint8Array>();
  const statuses = new Map<string, CkbInvoiceStatus>();
  const statusErrors: Error[] = [];
  const node: InvoiceNode = {
    createInvoice({ preimage }) {
      const paymentHashHex = `0x${createHash("sha256").update(preimage).digest("hex")}`;
      preimages.set(paymentHashHex, preimage);
      statuses.set(paymentHashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibd1${paymentHashHex.slice(2, 40)}`,
        paymentHashHex,
        amountShannons: undefined,
      });
    },
    readInvoiceStatus(paymentHash) {
      const error = statusErrors.shift();
      if (error !== undefined) return Promise.reject(error);
      const status = statuses.get(`0x${Buffer.from(paymentHash).toString("hex")}`);
      return status === undefined
        ? Promise.reject(new FiberRpcError("RPC_ERROR", "invoice not found"))
        : Promise.resolve(status);
    },
  };
  return { node, preimages, statuses, statusErrors };
}

function testGate(node: InvoiceNode): L402Gate {
  return createL402Gate({
    l402RootKey: new Uint8Array(32).fill(0xcd),
    node,
    usedTokens: createMemoryUsedTokenStore(),
    quotes: PLACEHOLDER_QUOTE_TABLE,
    now: () => Date.now(),
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
  });
}

const echoUse: ServeUse = (grant, request) =>
  Promise.resolve({ model: grant.model, reply: `echo ${request.prompt}` });

async function startService(
  probeNode: NodeProbe,
  logger: Logger,
  healthProbeTimeoutMs?: number,
  chat: { readonly gate?: L402Gate; readonly serveUse?: ServeUse } = {},
): Promise<string> {
  return listen(
    createServiceServer({
      logger,
      probeNode,
      gate: chat.gate ?? testGate(fakeInvoiceNode().node),
      serveUse: chat.serveUse ?? echoUse,
      ...(healthProbeTimeoutMs === undefined ? {} : { healthProbeTimeoutMs }),
    }),
  );
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .filter((server) => server.listening)
      .map(stop),
  );
});

describe("createServiceServer", () => {
  it("reports the node as reachable while the fake node answers", async () => {
    const node = await startFakeNode();
    const { logger } = captureLogger();
    const service = await startService(
      createNodeInfoProbe({ url: node.url, timeoutMs: 1000 }),
      logger,
    );
    const response = await fetch(`${service}/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ service: "ok", node: "reachable" });
  });

  it("reports the node as unreachable once the fake node is stopped", async () => {
    const node = await startFakeNode();
    const { logger } = captureLogger();
    const service = await startService(
      createNodeInfoProbe({ url: node.url, timeoutMs: 1000 }),
      logger,
    );
    await stop(node.server);
    const response = await fetch(`${service}/health`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ service: "ok", node: "unreachable" });
  });

  it("reports the node as unknown when the probe outlasts the health timeout", async () => {
    const { logger } = captureLogger();
    const neverSettles: NodeProbe = () => new Promise(() => undefined);
    const service = await startService(neverSettles, logger, 50);
    const response = await fetch(`${service}/health`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ service: "ok", node: "unknown" });
  });

  it("answers 500 and logs the failure when the probe throws", async () => {
    const { lines, logger } = captureLogger();
    const failing: NodeProbe = () => Promise.reject(new Error("probe broke"));
    const service = await startService(failing, logger);
    const response = await fetch(`${service}/health`);
    expect(response.status).toBe(500);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toContainEqual(
      expect.objectContaining({ level: "error", msg: "request failed" }),
    );
  });

  it("answers 404 JSON for an unknown path", async () => {
    const { logger } = captureLogger();
    const service = await startService(() => Promise.resolve("reachable"), logger);
    const response = await fetch(`${service}/nowhere`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not found" });
  });

  it("gives each request its own id, returns it and logs it on the request line", async () => {
    const { lines, logger } = captureLogger();
    const service = await startService(() => Promise.resolve("reachable"), logger);
    const first = await fetch(`${service}/health?verbose=1`, {
      headers: { "x-request-id": "client-chosen" },
    });
    const second = await fetch(`${service}/health`);
    const firstId = first.headers.get("x-request-id");
    const secondId = second.headers.get("x-request-id");
    expect(firstId).toMatch(/^[0-9a-f-]{36}$/);
    expect(secondId).toMatch(/^[0-9a-f-]{36}$/);
    expect(firstId).not.toBe(secondId);
    const requestLines = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(requestLines).toEqual([
      expect.objectContaining({
        level: "info",
        msg: "request",
        requestId: firstId,
        method: "GET",
        path: "/health",
        status: 200,
        durationMs: expect.any(Number) as unknown,
      }),
      expect.objectContaining({ msg: "request", requestId: secondId }),
    ]);
  });

  it("writes no secret value in any log line", async () => {
    const config = loadServiceConfig({
      FIBER_RPC_URL: "http://127.0.0.1:1",
      FIBER_CURRENCY: "Fibd",
      L402_ROOT_KEY: TEST_ROOT_KEY_HEX,
      FIBER_RPC_TOKEN: TEST_RPC_TOKEN,
      PROVIDER_EXAMPLE_API_KEY: TEST_PROVIDER_API_KEY,
    });
    const node = await startFakeNode();
    const { lines, logger } = captureLogger(config.secretValues);
    const probe = createNodeInfoProbe({
      url: node.url,
      authToken: TEST_RPC_TOKEN,
      timeoutMs: 1000,
    });
    const service = await startService(probe, logger);
    await fetch(`${service}/health`, { headers: { authorization: `Bearer ${TEST_RPC_TOKEN}` } });
    await fetch(`${service}/nowhere?key=${TEST_PROVIDER_API_KEY}`);
    await stop(node.server);
    await fetch(`${service}/health`);
    const failing: NodeProbe = () => Promise.reject(new Error(`failed with ${TEST_RPC_TOKEN}`));
    const failingService = await startService(failing, logger);
    await fetch(`${failingService}/health`);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    for (const line of lines) {
      for (const secret of [TEST_ROOT_KEY_HEX, TEST_RPC_TOKEN, TEST_PROVIDER_API_KEY]) {
        expect(line).not.toContain(secret);
      }
    }
  });
});

const CHAT_BODY = JSON.stringify({ model: "test-model", prompt: "a private prompt" });

async function startChat(serveUse: ServeUse = echoUse) {
  const fake = fakeInvoiceNode();
  const { lines, logger } = captureLogger();
  const service = await startService(() => Promise.resolve("reachable"), logger, undefined, {
    gate: testGate(fake.node),
    serveUse,
  });
  const post = (headers: Record<string, string> = {}, body = CHAT_BODY): Promise<Response> =>
    fetch(`${service}/v1/chat`, { method: "POST", headers, body });
  const challenge = async (headers: Record<string, string> = {}) => {
    const response = await post(headers);
    const header = response.headers.get("www-authenticate") ?? "";
    const match = /^L402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(header);
    if (match?.[1] === undefined || match[2] === undefined) throw new Error("no L402 challenge");
    return { response, header, token: match[1], invoice: match[2] };
  };
  const pay = (invoice: string): string => {
    const paymentHashHex = [...fake.preimages.keys()].find((hash) =>
      invoice.includes(hash.slice(2, 40)),
    );
    const preimage = paymentHashHex === undefined ? undefined : fake.preimages.get(paymentHashHex);
    if (paymentHashHex === undefined || preimage === undefined) throw new Error("unknown invoice");
    fake.statuses.set(paymentHashHex, "Paid");
    return Buffer.from(preimage).toString("hex");
  };
  return { ...fake, lines, post, challenge, pay };
}

describe("POST /v1/chat", () => {
  it("answers an unpaid request with 402, an L402 challenge and the quoted price", async () => {
    const chat = await startChat();
    const { response } = await chat.challenge();
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      error: "PAYMENT_REQUIRED",
      priceShannons: "100000000",
    });
    expect(chat.preimages.size).toBe(1);
  });

  it("serves a paid request once and refuses the same token again with TOKEN_REUSED", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const authorization = `L402 ${token}:${chat.pay(invoice)}`;
    const served = await chat.post({ authorization });
    expect(served.status).toBe(200);
    expect(await served.json()).toEqual({ model: "test-model", reply: "echo a private prompt" });
    const again = await chat.post({ authorization });
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "TOKEN_REUSED" });
    expect(again.headers.get("www-authenticate")).toBeNull();
  });

  it("refuses a preimage that does not match with 401 PREIMAGE_MISMATCH", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    chat.pay(invoice);
    const response = await chat.post({ authorization: `L402 ${token}:${"ab".repeat(32)}` });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "PREIMAGE_MISMATCH" });
  });

  it("answers 503 PAYMENT_UNCONFIRMED with Retry-After while the node cannot confirm", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const authorization = `L402 ${token}:${chat.pay(invoice)}`;
    chat.statusErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    const waiting = await chat.post({ authorization });
    expect(waiting.status).toBe(503);
    expect(waiting.headers.get("retry-after")).toBe("2");
    expect(await waiting.json()).toEqual({ error: "PAYMENT_UNCONFIRMED" });
    expect((await chat.post({ authorization })).status).toBe(200);
  });

  it("answers 500 when serving fails and serves the same token on its retry", async () => {
    let failures = 1;
    const chat = await startChat((grant, request) =>
      failures-- > 0 ? Promise.reject(new Error("provider down")) : echoUse(grant, request),
    );
    const { token, invoice } = await chat.challenge();
    const authorization = `L402 ${token}:${chat.pay(invoice)}`;
    expect((await chat.post({ authorization })).status).toBe(500);
    expect((await chat.post({ authorization })).status).toBe(200);
    expect((await chat.post({ authorization })).status).toBe(401);
  });

  it("returns the identical challenge for a retry with the same Idempotency-Key", async () => {
    const chat = await startChat();
    const first = await chat.challenge({ "idempotency-key": "use-1" });
    const second = await chat.challenge({ "idempotency-key": "use-1" });
    expect(second.header).toBe(first.header);
    expect(chat.preimages.size).toBe(1);
    const otherBody = JSON.stringify({ model: "test-model", prompt: "another prompt" });
    const reused = await chat.post({ "idempotency-key": "use-1" }, otherBody);
    expect(reused.status).toBe(400);
    expect(await reused.json()).toEqual({ error: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("refuses a bad body or key with 400 and a stable code, creating no invoice", async () => {
    const chat = await startChat();
    const cases: [Record<string, string>, string, string][] = [
      [{}, "not json", "BODY_INVALID"],
      [{}, JSON.stringify({ prompt: "no model" }), "BODY_INVALID"],
      [{}, JSON.stringify({ model: 7, prompt: "x" }), "BODY_INVALID"],
      [
        {},
        JSON.stringify({ model: "test-model", prompt: "x".repeat(17 * 1024) }),
        "BODY_TOO_LARGE",
      ],
      [{}, JSON.stringify({ model: "no-such-model", prompt: "x" }), "MODEL_UNKNOWN"],
      [{ "idempotency-key": "has spaces" }, CHAT_BODY, "IDEMPOTENCY_KEY_INVALID"],
    ];
    for (const [headers, body, code] of cases) {
      const response = await chat.post(headers, body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: code });
    }
    expect(chat.preimages.size).toBe(0);
  });

  it("logs the payment hash but never the token, preimage, invoice or prompt", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const preimageHex = chat.pay(invoice);
    await chat.post({ authorization: `L402 ${token}:${preimageHex}` });
    const paymentHashHex = createHash("sha256")
      .update(Buffer.from(preimageHex, "hex"))
      .digest("hex");
    const log = chat.lines.join("\n");
    expect(log).toContain(paymentHashHex);
    for (const secret of [token, preimageHex, invoice, "a private prompt"]) {
      expect(log).not.toContain(secret);
    }
  });
});

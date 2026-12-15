import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  APP_PROMPT_MAX_BYTES,
  creditAccountId,
  formatCreditKey,
  PROMPT_MAX_BYTES,
  type F402Grant,
} from "@payasyouask/core";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { afterEach, describe, expect, it } from "vitest";
import type { ChannelRoutesResult } from "#src/payments/channel-routes.ts";
import { createChatGateway, type ChatRoute } from "#src/chat/chat-gateway.ts";
import {
  CHAT_MODELS,
  chatQuoteTable,
  offeredChatModels,
  promptMaxBytesOf,
} from "#src/chat/chat-models.ts";
import { ChatProviderError, type ChatProvider } from "#src/chat/chat-provider.ts";
import { loadServiceConfig } from "#src/config.ts";
import { createCreditLedger, type TopUpLimits } from "#src/credit/credit-ledger.ts";
import { createCreditSpender } from "#src/credit/credit-spender.ts";
import { createCreditTopUps } from "#src/credit/credit-topups.ts";
import { createSimulatedImageGenerator, type ImageGenerator } from "#src/media/image-generator.ts";
import { createImageJobs } from "#src/media/image-jobs.ts";
import type { HoldInvoiceNode, InvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate, type F402Gate } from "#src/payments/f402-gate.ts";
import { createLogger, type Logger } from "#src/logging/logger.ts";
import { ModerationUnavailableError, type Moderation } from "#src/chat/moderation.ts";
import { createNodeInfoProbe, type NodeProbe } from "#src/payments/node-probe.ts";
import { createOpenAiCompatibleChatProvider } from "#src/chat/openai-compatible-chat-provider.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import {
  PLACEHOLDER_IMAGE_QUOTE_TABLE,
  PLACEHOLDER_QUOTE_TABLE,
  type QuoteTable,
} from "#src/pricing/quote.ts";
import { buildOperatorView } from "#src/http/operator-view.ts";
import { createServiceServer } from "#src/http/server.ts";
import { serveFromGateway, type ServeUse } from "#src/http/routes/chat-routes.ts";
import type { ServeFreeTry } from "#src/http/free-tries.ts";
import {
  createShareStore,
  DEFAULT_SHARE_LIMITS,
  MEMORY_SHARE_FILES,
} from "#src/storage/share-store.ts";
import { createUsageLedger, type LedgerLimits, type UsageLedger } from "#src/usage/usage-ledger.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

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
  const created: bigint[] = [];
  const node: InvoiceNode = {
    createInvoice({ preimage, priceShannons }) {
      created.push(priceShannons);
      const paymentHashHex = `0x${createHash("sha256").update(preimage).digest("hex")}`;
      preimages.set(paymentHashHex, preimage);
      statuses.set(paymentHashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibd1${paymentHashHex.slice(2, 40)}`,
        paymentHashHex,
        amountShannons: priceShannons,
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
  return { node, preimages, statuses, statusErrors, created };
}

function testGate(
  node: InvoiceNode,
  prices: QuoteTable = PLACEHOLDER_QUOTE_TABLE,
  now: () => number = Date.now,
): F402Gate {
  return createF402Gate({
    f402RootKey: new Uint8Array(32).fill(0xcd),
    node,
    usedTokens: createMemoryUsedTokenStore(),
    // 1 US cent per CKB, observed a millisecond ago: a reading from the future is stale.
    quotes: createQuoteBook({
      prices,
      rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: now() - 1 }),
      feeRatePpm: 100_000n,
      now,
      maxRateAgeMs: 120_000,
      validitySec: 60,
      isSimulated: true,
    }),
    now,
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
  });
}

// A stub provider standing in for a real one: it answers "echo <prompt>" in two deltas.
const echoProvider: ChatProvider = async function* echo(request) {
  await Promise.resolve();
  yield { delta: "echo " };
  yield { delta: request.prompt };
  yield { finishReason: "stop" };
};

function gatewayOf(
  provider: ChatProvider,
  models: readonly string[] = ["test-model"],
  isSimulated = false,
) {
  const routes = new Map(
    models.map((model): [string, ChatRoute] => [
      model,
      { provider, providerModelId: `vendor/${model}`, simulated: isSimulated },
    ]),
  );
  return createChatGateway({ routes, sleep: () => Promise.resolve() });
}

const useOf = (provider: ChatProvider, models?: readonly string[]): ServeUse =>
  serveFromGateway(gatewayOf(provider, models));

const echoUse = useOf(echoProvider);

type AnswerLines = {
  readonly text: string;
  readonly deltas: number;
  readonly last: Record<string, unknown> | undefined;
};

async function readAnswer(response: Response): Promise<AnswerLines> {
  const lines = (await response.text())
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const deltas = lines.flatMap((line) => (typeof line.delta === "string" ? [line.delta] : []));
  return { text: deltas.join(""), deltas: deltas.length, last: lines.at(-1) };
}

async function startService(
  probeNode: NodeProbe,
  logger: Logger,
  healthProbeTimeoutMs?: number,
  chat: {
    readonly gate?: F402Gate;
    readonly serveUse?: ServeUse;
    readonly moderation?: Moderation;
    readonly promptMaxBytesOf?: (model: string) => number;
  } = {},
): Promise<string> {
  return listen(
    createServiceServer({
      logger,
      probeNode,
      gate: chat.gate ?? testGate(fakeInvoiceNode().node),
      serveUse: chat.serveUse ?? echoUse,
      ...(chat.moderation === undefined ? {} : { moderation: chat.moderation }),
      ...(chat.promptMaxBytesOf === undefined ? {} : { promptMaxBytesOf: chat.promptMaxBytesOf }),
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
      F402_ROOT_KEY: TEST_ROOT_KEY_HEX,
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

const refuseAll: Moderation = () =>
  Promise.resolve({ refuse: "CONTENT_REFUSED", category: "hate" });

const CHAT_BODY = JSON.stringify({ model: "test-model", prompt: "a private prompt" });

async function startChat(
  serveUse: ServeUse = echoUse,
  moderation?: Moderation,
  promptMaxBytesOf?: (model: string) => number,
) {
  const fake = fakeInvoiceNode();
  const { lines, logger } = captureLogger();
  const service = await startService(() => Promise.resolve("reachable"), logger, undefined, {
    gate: testGate(fake.node),
    serveUse,
    ...(moderation === undefined ? {} : { moderation }),
    ...(promptMaxBytesOf === undefined ? {} : { promptMaxBytesOf }),
  });
  const post = (headers: Record<string, string> = {}, body = CHAT_BODY): Promise<Response> =>
    fetch(`${service}/v1/chat`, { method: "POST", headers, body });
  const challenge = async (headers: Record<string, string> = {}, body = CHAT_BODY) => {
    const response = await post(headers, body);
    const header = response.headers.get("www-authenticate") ?? "";
    const match = /^F402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(header);
    if (match?.[1] === undefined || match[2] === undefined) throw new Error("no F402 challenge");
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
  it("answers an unpaid request with 402, an F402 challenge and the quoted price", async () => {
    const chat = await startChat();
    const { response } = await chat.challenge();
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      error: "PAYMENT_REQUIRED",
      priceShannons: "100000000",
      feeShannons: "10000000",
      totalShannons: "110000000",
      validUntilMs: expect.any(Number) as number,
    });
    expect(chat.preimages.size).toBe(1);
  });

  it("serves a paid request once and refuses the same token again with TOKEN_REUSED", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const authorization = `F402 ${token}:${chat.pay(invoice)}`;
    const served = await chat.post({ authorization });
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(served.headers.get("x-simulated")).toBeNull();
    const answer = await readAnswer(served);
    expect(answer.text).toBe("echo a private prompt");
    expect(answer.deltas).toBeGreaterThanOrEqual(2);
    expect(answer.last).toEqual({ done: true, model: "test-model", finishReason: "stop" });
    const again = await chat.post({ authorization });
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "TOKEN_REUSED" });
    expect(again.headers.get("www-authenticate")).toBeNull();
  });

  it("refuses a preimage that does not match with 401 PREIMAGE_MISMATCH", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    chat.pay(invoice);
    const response = await chat.post({ authorization: `F402 ${token}:${"ab".repeat(32)}` });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "PREIMAGE_MISMATCH" });
  });

  it("answers 503 PAYMENT_UNCONFIRMED with Retry-After while the node cannot confirm", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const authorization = `F402 ${token}:${chat.pay(invoice)}`;
    chat.statusErrors.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    const waiting = await chat.post({ authorization });
    expect(waiting.status).toBe(503);
    expect(waiting.headers.get("retry-after")).toBe("2");
    expect(await waiting.json()).toEqual({ error: "PAYMENT_UNCONFIRMED" });
    expect((await chat.post({ authorization })).status).toBe(200);
  });

  it("answers 503 ANSWER_UNAVAILABLE when no attempt answers, then serves the token", async () => {
    const provider = { isDown: true };
    const chat = await startChat(
      useOf(async function* flaky(request, signal) {
        if (provider.isDown)
          throw new ChatProviderError("PROVIDER_UNAVAILABLE", { httpStatus: 503 });
        yield* echoProvider(request, signal);
      }),
    );
    const { token, invoice } = await chat.challenge();
    const authorization = `F402 ${token}:${chat.pay(invoice)}`;
    const unavailable = await chat.post({ authorization });
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("retry-after")).toBe("2");
    expect(await unavailable.json()).toMatchObject({ error: "ANSWER_UNAVAILABLE" });
    provider.isDown = false;
    const served = await chat.post({ authorization });
    expect(served.status).toBe(200);
    expect((await readAnswer(served)).text).toBe("echo a private prompt");
    expect((await chat.post({ authorization })).status).toBe(401);
  });

  it("ends a cut answer with ANSWER_INTERRUPTED, then serves it in full", async () => {
    let attempts = 0;
    const chat = await startChat(
      useOf(async function* breaksOnce(request, signal) {
        attempts += 1;
        if (attempts > 1) {
          yield* echoProvider(request, signal);
          return;
        }
        yield { delta: "echo " };
        throw new ChatProviderError("PROVIDER_UNAVAILABLE");
      }),
    );
    const { token, invoice } = await chat.challenge();
    const authorization = `F402 ${token}:${chat.pay(invoice)}`;
    const cut = await chat.post({ authorization });
    expect(cut.status).toBe(200);
    const partial = await readAnswer(cut);
    expect(partial.text).toBe("echo ");
    expect(partial.last).toEqual({ error: "ANSWER_INTERRUPTED" });
    const served = await chat.post({ authorization });
    const answer = await readAnswer(served);
    expect(answer.text).toBe("echo a private prompt");
    expect(answer.last).toMatchObject({ done: true, finishReason: "stop" });
    expect((await chat.post({ authorization })).status).toBe(401);
  });

  it("refuses a retry after the token expired with TOKEN_EXPIRED", async () => {
    const clock = { nowMs: Date.now() };
    const fake = fakeInvoiceNode();
    const service = await startService(
      () => Promise.resolve("reachable"),
      captureLogger().logger,
      undefined,
      {
        gate: testGate(fake.node, PLACEHOLDER_QUOTE_TABLE, () => clock.nowMs),
        serveUse: useOf(() => {
          throw new ChatProviderError("PROVIDER_UNAVAILABLE");
        }),
      },
    );
    const post = (headers: Record<string, string> = {}) =>
      fetch(`${service}/v1/chat`, { method: "POST", headers, body: CHAT_BODY });
    const header = (await post()).headers.get("www-authenticate") ?? "";
    const token = /token="([0-9a-f]+)"/.exec(header)?.[1] ?? "";
    const [hash, preimage] = [...fake.preimages][0] ?? ["", new Uint8Array()];
    fake.statuses.set(hash, "Paid");
    const authorization = `F402 ${token}:${Buffer.from(preimage).toString("hex")}`;
    expect((await post({ authorization })).status).toBe(503);
    clock.nowMs += 24 * 3600 * 1000;
    const expired = await post({ authorization });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "TOKEN_EXPIRED" });
  });

  it("never sends more than the token's output cap when a provider ignores it", async () => {
    const chat = await startChat(
      useOf(async function* endless() {
        await Promise.resolve();
        for (let index = 0; index < 100; index += 1) yield { delta: "x".repeat(1000) };
        yield { finishReason: "stop" };
      }),
    );
    const { token, invoice } = await chat.challenge();
    const served = await chat.post({ authorization: `F402 ${token}:${chat.pay(invoice)}` });
    const answer = await readAnswer(served);
    const capTokens = PLACEHOLDER_QUOTE_TABLE.get("test-model")?.outputCapTokens ?? 0;
    expect(answer.text.length).toBe(capTokens * 8);
    expect(answer.last).toMatchObject({ done: true, finishReason: "length" });
  });

  it("answers each offered chat model with a stream", async () => {
    const offered = offeredChatModels(CHAT_MODELS, { openrouter: "test-openrouter-key" }, 20);
    const models = offered.map((model) => model.name);
    const fake = fakeInvoiceNode();
    const service = await startService(
      () => Promise.resolve("reachable"),
      captureLogger().logger,
      undefined,
      {
        gate: testGate(fake.node, chatQuoteTable(offered)),
        serveUse: useOf(echoProvider, models),
      },
    );
    expect(models.length).toBeGreaterThan(1);
    for (const model of models) {
      const body = JSON.stringify({ model, prompt: "hello" });
      const post = (headers: Record<string, string> = {}) =>
        fetch(`${service}/v1/chat`, { method: "POST", headers, body });
      const header = (await post()).headers.get("www-authenticate") ?? "";
      const token = /token="([0-9a-f]+)"/.exec(header)?.[1] ?? "";
      const paid = [...fake.statuses].find(([, status]) => status === "Open")?.[0] ?? "";
      fake.statuses.set(paid, "Paid");
      const preimage = Buffer.from(fake.preimages.get(paid) ?? new Uint8Array()).toString("hex");
      const served = await post({ authorization: `F402 ${token}:${preimage}` });
      expect(served.status).toBe(200);
      const answer = await readAnswer(served);
      expect(answer.text).toBe("echo hello");
      expect(answer.last).toEqual({ done: true, model, finishReason: "stop" });
    }
  });

  it("labels a simulated answer in its header and its last line", async () => {
    const chat = await startChat(serveFromGateway(gatewayOf(echoProvider, ["test-model"], true)));
    const { token, invoice } = await chat.challenge();
    const served = await chat.post({ authorization: `F402 ${token}:${chat.pay(invoice)}` });
    expect(served.headers.get("x-simulated")).toBe("true");
    expect((await readAnswer(served)).last).toMatchObject({ simulated: true });
  });

  it("never sends the provider key to the client, whatever the outcome", async () => {
    const mode = { status: 200 };
    const encoder = new TextEncoder();
    // Assumes an OpenAI-format endpoint; its error body echoes the key, never to be relayed.
    const fakeFetch = ((_input: string | URL | Request, init?: RequestInit) => {
      const key = new Headers(init?.headers).get("authorization") ?? "";
      if (mode.status !== 200) return Promise.resolve(new Response(`bad ${key}`, mode));
      const sse = [
        'data: {"choices":[{"delta":{"content":"hi"}}]}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
        "data: [DONE]",
        "",
      ].join("\n\n");
      return Promise.resolve(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(sse));
              controller.close();
            },
          }),
        ),
      );
    }) as typeof fetch;
    const provider = createOpenAiCompatibleChatProvider({
      baseUrl: "https://provider.example/api/v1",
      providerApiKey: TEST_PROVIDER_API_KEY,
      fetch: fakeFetch,
      maxTokensField: "max_tokens",
      timeouts: { firstDeltaTimeoutMs: 1000, idleTimeoutMs: 1000, answerTimeoutMs: 5000 },
    });
    const chat = await startChat(useOf(provider));
    const seen: string[] = [];
    const record = async (response: Response) => {
      seen.push(JSON.stringify([...response.headers]), await response.text());
      return response.status;
    };
    const first = await chat.challenge();
    seen.push(first.header, JSON.stringify(await first.response.json()));
    const authorization = `F402 ${first.token}:${chat.pay(first.invoice)}`;
    mode.status = 503;
    expect(await record(await chat.post({ authorization }))).toBe(503);
    mode.status = 200;
    expect(await record(await chat.post({ authorization }))).toBe(200);
    expect(await record(await chat.post({ authorization }))).toBe(401);
    for (const part of seen) expect(part).not.toContain(TEST_PROVIDER_API_KEY);
  });

  it("logs ids and payment hashes only: no prompt, no answer and no provider key", async () => {
    let attempts = 0;
    const fake = fakeInvoiceNode();
    const { lines, logger } = captureLogger([TEST_PROVIDER_API_KEY]);
    const service = await startService(() => Promise.resolve("reachable"), logger, undefined, {
      gate: testGate(fake.node),
      serveUse: useOf(async function* scripted(request) {
        attempts += 1;
        await Promise.resolve();
        // Attempts 1-3: unavailable before any delta; 4: cut after one delta; 5: a whole answer.
        if (attempts <= 3) throw new ChatProviderError("PROVIDER_UNAVAILABLE", { httpStatus: 502 });
        yield { delta: "secret answer " };
        if (attempts === 4) throw new ChatProviderError("PROVIDER_UNAVAILABLE");
        yield { delta: request.prompt };
        yield { finishReason: "stop" };
      }),
    });
    const post = (headers: Record<string, string> = {}) =>
      fetch(`${service}/v1/chat`, { method: "POST", headers, body: CHAT_BODY });
    const header = (await post()).headers.get("www-authenticate") ?? "";
    const token = /token="([0-9a-f]+)"/.exec(header)?.[1] ?? "";
    const [hash, preimage] = [...fake.preimages][0] ?? ["", new Uint8Array()];
    fake.statuses.set(hash, "Paid");
    const authorization = `F402 ${token}:${Buffer.from(preimage).toString("hex")}`;
    expect((await post({ authorization })).status).toBe(503);
    await (await post({ authorization })).text();
    await (await post({ authorization })).text();
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    const allowed = new Set([
      "time",
      "level",
      "msg",
      "requestId",
      "paymentHash",
      "code",
      "attempt",
      "httpStatus",
      "method",
      "path",
      "status",
      "durationMs",
      "remaining",
    ]);
    for (const line of parsed) {
      for (const field of Object.keys(line)) expect(allowed).toContain(field);
      expect(line.requestId).toEqual(expect.any(String));
    }
    const log = lines.join("\n");
    for (const kept of ["a private prompt", "secret answer", TEST_PROVIDER_API_KEY]) {
      expect(log).not.toContain(kept);
    }
    const paymentHash = hash.slice(2);
    for (const msg of ["answer unavailable", "answer interrupted", "use served"]) {
      expect(parsed).toContainEqual(expect.objectContaining({ msg, paymentHash }));
    }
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
        JSON.stringify({ model: "test-model", prompt: "x".repeat(257 * 1024) }),
        "BODY_TOO_LARGE",
      ],
      [{}, JSON.stringify({ model: "test-model", prompt: "x".repeat(4097) }), "PROMPT_TOO_LONG"],
      [{}, JSON.stringify({ model: "test-model", prompt: "ệ".repeat(1366) }), "PROMPT_TOO_LONG"],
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

  it("takes a prompt up to an app model's own cap, and the usual cap for other models", async () => {
    const chat = await startChat(echoUse, undefined, promptMaxBytesOf);
    const long = "x".repeat(PROMPT_MAX_BYTES + 1);
    const app = await chat.post({}, JSON.stringify({ model: "test-model:app", prompt: long }));
    expect(app.status).toBe(402);
    const plain = await chat.post({}, JSON.stringify({ model: "test-model", prompt: long }));
    expect(plain.status).toBe(400);
    expect(await plain.json()).toEqual({ error: "PROMPT_TOO_LONG" });
    const tooLong = "x".repeat(APP_PROMPT_MAX_BYTES + 1);
    const over = await chat.post({}, JSON.stringify({ model: "test-model:app", prompt: tooLong }));
    expect(over.status).toBe(400);
    expect(await over.json()).toEqual({ error: "PROMPT_TOO_LONG" });
    expect(chat.preimages.size).toBe(1);
  });

  it("logs the payment hash but never the token, preimage, invoice or prompt", async () => {
    const chat = await startChat();
    const { token, invoice } = await chat.challenge();
    const preimageHex = chat.pay(invoice);
    await chat.post({ authorization: `F402 ${token}:${preimageHex}` });
    const paymentHashHex = createHash("sha256")
      .update(Buffer.from(preimageHex, "hex"))
      .digest("hex");
    const log = chat.lines.join("\n");
    expect(log).toContain(paymentHashHex);
    for (const secret of [token, preimageHex, invoice, "a private prompt"]) {
      expect(log).not.toContain(secret);
    }
  });

  it("ignores a price, amount or output cap the client sends in the body or a header", async () => {
    const grants: F402Grant[] = [];
    const chat = await startChat((grant, request, sink, signal) => {
      grants.push(grant);
      return echoUse(grant, request, sink, signal);
    });
    const clientPriced = JSON.stringify({
      model: "test-model",
      prompt: "a private prompt",
      priceShannons: "1",
      amountShannons: "1",
      totalShannons: "1",
      outputCapTokens: 999_999,
    });
    const headers = { "x-price-shannons": "1", "x-amount-shannons": "1" };
    const { response, token, invoice } = await chat.challenge(headers, clientPriced);
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({
      error: "PAYMENT_REQUIRED",
      priceShannons: "100000000",
      feeShannons: "10000000",
      totalShannons: "110000000",
      validUntilMs: expect.any(Number) as number,
    });
    expect(chat.created).toEqual([100_000_000n]);
    const authorization = `F402 ${token}:${chat.pay(invoice)}`;
    const served = await chat.post({ ...headers, authorization }, clientPriced);
    expect(served.status).toBe(200);
    await readAnswer(served);
    const capTokens = PLACEHOLDER_QUOTE_TABLE.get("test-model")?.outputCapTokens;
    expect(capTokens).toBe(1024);
    expect(grants).toEqual([
      expect.objectContaining({ priceShannons: 100_000_000n, outputCapTokens: capTokens }),
    ]);
  });
});

// Fake hold node as fnn 0.10.1 behaves when observed: Open on creation, Paid after a settle with
// the preimage of a Received hold, Cancelled after a cancel.
function fakeHoldNode() {
  const statuses = new Map<string, CkbInvoiceStatus>();
  const settled = new Map<string, string>();
  const created: bigint[] = [];
  const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
  const node: HoldInvoiceNode = {
    createHoldInvoice({ paymentHash, priceShannons }) {
      created.push(priceShannons);
      const hashHex = hexOf(paymentHash);
      statuses.set(hashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibd1${hashHex.slice(0, 40)}`,
        paymentHashHex: `0x${hashHex}`,
        amountShannons: 400_000_000n,
      });
    },
    readInvoiceStatus(paymentHash) {
      const status = statuses.get(hexOf(paymentHash));
      return status === undefined
        ? Promise.reject(new FiberRpcError("RPC_ERROR", "invoice not found"))
        : Promise.resolve(status);
    },
    settleHold({ paymentHash, preimage }) {
      const hashHex = hexOf(paymentHash);
      if (statuses.get(hashHex) !== "Received") {
        return Promise.reject(new FiberRpcError("RPC_ERROR", "Invoice is still open"));
      }
      statuses.set(hashHex, "Paid");
      settled.set(hashHex, hexOf(preimage));
      return Promise.resolve();
    },
    cancelHold(paymentHash) {
      statuses.set(hexOf(paymentHash), "Cancelled");
      return Promise.resolve("Cancelled");
    },
  };
  return { node, statuses, settled, created };
}

const IMAGE_PROMPT = "a private image prompt";
const IMAGE_BODY = JSON.stringify({ model: "test-image-model", prompt: IMAGE_PROMPT });
const SIMULATED_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

async function startImages(budget?: UsageLedger, moderation?: Moderation) {
  const fake = fakeHoldNode();
  const { lines, logger } = captureLogger();
  const preimages: string[] = [];
  const images = createImageJobs({
    node: fake.node,
    generator: () =>
      Promise.resolve({ ok: { bytes: SIMULATED_PNG, mimeType: "image/png" }, simulated: true }),
    f402RootKey: new Uint8Array(32).fill(0xcd),
    // 1 US cent per CKB, observed a millisecond ago: a reading from the future is stale.
    quotes: createQuoteBook({
      prices: PLACEHOLDER_IMAGE_QUOTE_TABLE,
      rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() - 1 }),
      feeRatePpm: 100_000n,
      now: () => Date.now(),
      maxRateAgeMs: 120_000,
      validitySec: 60,
      isSimulated: true,
    }),
    holdLimitMs: 600_000,
    pollIntervalMs: 5,
    ...(budget === undefined ? {} : { budget }),
    now: () => Date.now(),
    // Records each 32-byte draw: the first of each challenge is its preimage.
    randomBytes: (size) => {
      const bytes = crypto.getRandomValues(new Uint8Array(size));
      if (size === 32) preimages.push(Buffer.from(bytes).toString("hex"));
      return bytes;
    },
    onError: (error) => {
      throw error;
    },
  });
  stoppers.push(images.stop);
  const service = await listen(
    createServiceServer({
      logger,
      probeNode: () => Promise.resolve("reachable"),
      gate: testGate(fakeInvoiceNode().node),
      serveUse: echoUse,
      images,
      ...(moderation === undefined ? {} : { moderation }),
    }),
  );
  const create = async (headers: Record<string, string> = {}, body = IMAGE_BODY) => {
    const response = await fetch(`${service}/v1/images`, { method: "POST", headers, body });
    const header = response.headers.get("www-authenticate") ?? "";
    const token = /^F402 token="([0-9a-f]+)"/.exec(header)?.[1] ?? "";
    const json = (await response.json()) as Record<string, string>;
    return { response, header, token, body: json, hash: json.paymentHash ?? "" };
  };
  const status = async (hash: string) => {
    const response = await fetch(`${service}/v1/images/${hash}`);
    return { code: response.status, body: await response.json() };
  };
  const content = (hash: string, authorization?: string) =>
    fetch(`${service}/v1/images/${hash}/content`, {
      headers: authorization === undefined ? {} : { authorization },
    });
  const chat = (authorization: string) =>
    fetch(`${service}/v1/chat`, {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify({ model: "test-image-model", prompt: "chat with an image token" }),
    });
  const deliver = async (hash: string): Promise<string> => {
    fake.statuses.set(hash, "Received");
    for (let tries = 0; tries < 200 && fake.settled.get(hash) === undefined; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return fake.settled.get(hash) ?? "";
  };
  return { ...fake, lines, preimages, create, status, content, chat, deliver };
}

const stoppers: (() => void)[] = [];
afterEach(() => {
  for (const stopJobs of stoppers.splice(0)) stopJobs();
});

describe("image routes", () => {
  it("refuses a prompt above the cap with 400 PROMPT_TOO_LONG, creating no invoice", async () => {
    const images = await startImages();
    const body = JSON.stringify({ model: "test-image-model", prompt: "x".repeat(4097) });
    const { response, body: json } = await images.create({}, body);
    expect(response.status).toBe(400);
    expect(json).toEqual({ error: "PROMPT_TOO_LONG" });
    expect(images.preimages).toHaveLength(0);
  });

  it("takes a known aspect ratio for an image, and refuses any other", async () => {
    const images = await startImages();
    const wide = await images.create(
      {},
      JSON.stringify({ model: "test-image-model", prompt: "sky", aspectRatio: "16:9" }),
    );
    expect(wide.response.status).toBe(402);
    const odd = await images.create(
      {},
      JSON.stringify({ model: "test-image-model", prompt: "sky", aspectRatio: "7:5" }),
    );
    expect(odd.response.status).toBe(400);
    expect(odd.body.error).toBe("BODY_INVALID");
  });

  it("answers an image request with 402, a challenge, the price and the payment hash", async () => {
    const images = await startImages();
    const { response, body, hash, token } = await images.create();
    expect(response.status).toBe(402);
    expect(body).toEqual({
      error: "PAYMENT_REQUIRED",
      priceShannons: "400000000",
      feeShannons: "40000000",
      totalShannons: "440000000",
      validUntilMs: expect.any(Number) as number,
      paymentHash: hash,
    });
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(token).not.toBe("");
    expect(await images.status(hash)).toEqual({ code: 200, body: { status: "awaiting_payment" } });
  });

  it("returns the same challenge for the same Idempotency-Key and body", async () => {
    const images = await startImages();
    const first = await images.create({ "idempotency-key": "image-1" });
    const second = await images.create({ "idempotency-key": "image-1" });
    expect(second.header).toBe(first.header);
    expect(images.statuses.size).toBe(1);
  });

  it("answers 404 JOB_UNKNOWN for a payment hash it does not know", async () => {
    const images = await startImages();
    expect(await images.status("ab".repeat(32))).toEqual({
      code: 404,
      body: { error: "JOB_UNKNOWN" },
    });
    expect((await images.content("ab".repeat(32))).status).toBe(404);
  });

  it("refuses the image without a preimage, with a wrong one, and before delivery", async () => {
    const images = await startImages();
    const { hash, token } = await images.create();
    const missing = await images.content(hash);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "TOKEN_MALFORMED" });
    const wrong = await images.content(hash, `F402 ${token}:${"ab".repeat(32)}`);
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "PREIMAGE_MISMATCH" });
  });

  it("answers 409 IMAGE_NOT_DELIVERED to a valid preimage before delivery", async () => {
    const images = await startImages();
    const { hash, token } = await images.create();
    const preimage = images.preimages.find(
      (candidate) =>
        createHash("sha256").update(Buffer.from(candidate, "hex")).digest("hex") === hash,
    );
    const early = await images.content(hash, `F402 ${token}:${String(preimage)}`);
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: "IMAGE_NOT_DELIVERED" });
  });

  it("serves a delivered image twice with a valid preimage and logs no secret", async () => {
    const images = await startImages();
    const { hash, token } = await images.create();
    const preimage = await images.deliver(hash);
    expect(createHash("sha256").update(Buffer.from(preimage, "hex")).digest("hex")).toBe(hash);
    expect(await images.status(hash)).toEqual({
      code: 200,
      body: { status: "delivered", simulated: true },
    });
    for (let round = 0; round < 2; round += 1) {
      const served = await images.content(`0x${hash}`, `F402 ${token}:${preimage}`);
      expect(served.status).toBe(200);
      expect(served.headers.get("content-type")).toBe("image/png");
      expect(new Uint8Array(await served.arrayBuffer())).toEqual(SIMULATED_PNG);
    }
    const imageText = Buffer.from(SIMULATED_PNG).toString("latin1");
    for (const line of images.lines) {
      for (const secret of [preimage, token, IMAGE_PROMPT, imageText]) {
        expect(line).not.toContain(secret);
      }
    }
  });

  it("labels a delivered simulated image in its status and its download", async () => {
    const images = await startImages();
    const { hash, token } = await images.create();
    const preimage = await images.deliver(hash);
    expect(await images.status(hash)).toEqual({
      code: 200,
      body: { status: "delivered", simulated: true },
    });
    const served = await images.content(hash, `F402 ${token}:${preimage}`);
    expect(served.headers.get("x-simulated")).toBe("true");
  });

  it("refuses with 401 TOKEN_JOB_MISMATCH the token and preimage of another image", async () => {
    const images = await startImages();
    const first = await images.create({ "idempotency-key": "first" });
    const second = await images.create({ "idempotency-key": "second" });
    const preimage = await images.deliver(first.hash);
    const refused = await images.content(second.hash, `F402 ${first.token}:${preimage}`);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "TOKEN_JOB_MISMATCH" });
  });

  it("ignores a price or amount the client sends for an image, in body or header", async () => {
    const images = await startImages();
    const plain = await images.create();
    const clientPriced = JSON.stringify({
      model: "test-image-model",
      prompt: IMAGE_PROMPT,
      priceShannons: "1",
      amountShannons: "1",
      totalShannons: "1",
    });
    const priced = await images.create({ "x-price-shannons": "1" }, clientPriced);
    expect(priced.response.status).toBe(402);
    expect(priced.body).toEqual({
      ...plain.body,
      validUntilMs: expect.any(Number) as number,
      paymentHash: priced.hash,
    });
    expect(plain.body.priceShannons).toBe("400000000");
    expect(images.created).toEqual([400_000_000n, 400_000_000n]);
  });

  it("refuses a paid image token on /v1/chat with 401 TOKEN_MODEL_MISMATCH", async () => {
    const images = await startImages();
    const { hash, token } = await images.create();
    const preimage = await images.deliver(hash);
    const refused = await images.chat(`F402 ${token}:${preimage}`);
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: "TOKEN_MODEL_MISMATCH" });
  });
});

describe("GET /v1/quotes", () => {
  const prices = new Map([
    ...PLACEHOLDER_QUOTE_TABLE,
    ...PLACEHOLDER_IMAGE_QUOTE_TABLE,
    ["test-video", { priceUsdMicros: 240_000n, outputCapTokens: 0, videoSeconds: 4 }],
  ]);
  const NOW_MS = 1_800_000_000_000;

  // Assumption of the fake: the clock moves only when a test moves it; the rate is a plain value.
  async function startQuotes() {
    const state = { rate: 1_000_000n, ageMs: 0 };
    const quotes = createQuoteBook({
      prices,
      rate: () => ({ ckbRateMicroUsdCentsPerCkb: state.rate, observedAtMs: NOW_MS - state.ageMs }),
      feeRatePpm: 100_000n,
      now: () => NOW_MS,
      maxRateAgeMs: 120_000,
      validitySec: 60,
      isSimulated: true,
    });
    const fake = fakeInvoiceNode();
    const service = await listen(
      createServiceServer({
        logger: captureLogger().logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: createF402Gate({
          f402RootKey: new Uint8Array(32).fill(0xcd),
          node: fake.node,
          usedTokens: createMemoryUsedTokenStore(),
          quotes,
          now: () => NOW_MS,
          randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
        }),
        serveUse: echoUse,
        quotes,
      }),
    );
    return { state, service };
  }

  it("lists each model's kind, price in US dollars and CKB, fee and validity", async () => {
    const { service } = await startQuotes();
    const response = await fetch(`${service}/v1/quotes`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      simulated: true,
      quotes: [
        {
          model: "test-model",
          kind: "chat",
          priceUsdMicros: "10000",
          priceShannons: "100000000",
          feeShannons: "10000000",
          totalShannons: "110000000",
          rate: "1000000",
          quotedAtMs: NOW_MS,
          validUntilMs: NOW_MS + 60_000,
        },
        {
          model: "test-model:doc",
          kind: "chat",
          priceUsdMicros: "40000",
          priceShannons: "400000000",
          feeShannons: "40000000",
          totalShannons: "440000000",
          rate: "1000000",
          quotedAtMs: NOW_MS,
          validUntilMs: NOW_MS + 60_000,
        },
        {
          model: "test-model:app",
          kind: "chat",
          priceUsdMicros: "100000",
          priceShannons: "1000000000",
          feeShannons: "100000000",
          totalShannons: "1100000000",
          rate: "1000000",
          quotedAtMs: NOW_MS,
          validUntilMs: NOW_MS + 60_000,
        },
        {
          model: "test-image-model",
          kind: "image",
          priceUsdMicros: "40000",
          priceShannons: "400000000",
          feeShannons: "40000000",
          totalShannons: "440000000",
          rate: "1000000",
          quotedAtMs: NOW_MS,
          validUntilMs: NOW_MS + 60_000,
        },
        {
          // A video is sold on the image path, and says it is a video of so many seconds.
          model: "test-video",
          kind: "image",
          media: "video",
          videoSeconds: 4,
          priceUsdMicros: "240000",
          priceShannons: "2400000000",
          feeShannons: "240000000",
          totalShannons: "2640000000",
          rate: "1000000",
          quotedAtMs: NOW_MS,
          validUntilMs: NOW_MS + 60_000,
        },
      ],
    });
  });

  it("changes the quote when the rate changes", async () => {
    const { service, state } = await startQuotes();
    state.rate = 2_000_000n;
    const body = (await (await fetch(`${service}/v1/quotes?model=test-model`)).json()) as {
      quotes: { priceShannons: string; rate: string }[];
    };
    expect(body.quotes).toHaveLength(1);
    expect(body.quotes[0]).toMatchObject({ priceShannons: "50000000", rate: "2000000" });
  });

  it("answers 404 MODEL_UNKNOWN for a model that is not priced", async () => {
    const { service } = await startQuotes();
    for (const model of ["no-such-model", "toString"]) {
      const response = await fetch(`${service}/v1/quotes?model=${model}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "MODEL_UNKNOWN" });
    }
  });

  it("answers 503 RATE_STALE with retry-after when the rate is too old", async () => {
    const { service, state } = await startQuotes();
    state.ageMs = 120_000;
    for (const path of ["/v1/quotes", "/v1/quotes?model=test-model"]) {
      const response = await fetch(`${service}${path}`);
      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe("2");
      expect(await response.json()).toEqual({ error: "RATE_STALE" });
    }
  });

  it("answers a challenge on a stale rate with 503 RATE_STALE and no invoice", async () => {
    const { service, state } = await startQuotes();
    state.ageMs = 120_000;
    const response = await fetch(`${service}/v1/chat`, { method: "POST", body: CHAT_BODY });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(await response.json()).toEqual({ error: "RATE_STALE" });
  });
});

describe("free tries and daily caps", () => {
  const DEVICE = "device-id-0123456789abcd";
  const OPERATOR_TOKEN = "operator-token-0123456789-abcdefghij";
  const NOW_MS = Date.UTC(2026, 11, 7, 12);
  const limits = (override: Partial<LedgerLimits> = {}): LedgerLimits => ({
    freeTriesPerDevicePerDay: 5,
    freeTryDailyCap: 100,
    freeTryModel: "test-model",
    modelDailyCaps: new Map(),
    defaultModelDailyCap: 100,
    globalDailyCap: 100,
    maxDevicesPerDay: 100,
    unpaidChallengesPerClient: 100,
    ...override,
  });

  async function start(
    override: Partial<LedgerLimits> = {},
    hasOperator = true,
    clientAddressHeader?: string,
  ) {
    const ledger = createUsageLedger({ limits: limits(override) });
    const clock = { nowMs: NOW_MS };
    const provider = { isDown: false, breaksAfterDelta: false };
    const freeGateway = gatewayOf(
      async function* flaky(request, signal) {
        if (provider.isDown) throw new ChatProviderError("PROVIDER_UNAVAILABLE");
        if (provider.breaksAfterDelta) {
          yield { delta: "echo " };
          throw new ChatProviderError("PROVIDER_UNAVAILABLE");
        }
        yield* echoProvider(request, signal);
      },
      ["test-model"],
      true,
    );
    const freeServe: ServeFreeTry = (request, sink, signal) =>
      freeGateway.answer({ ...request, outputCapTokens: 1024 }, sink, signal);
    const fake = fakeInvoiceNode();
    const { lines, logger } = captureLogger([OPERATOR_TOKEN]);
    const url = await listen(
      createServiceServer({
        logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: createF402Gate({
          f402RootKey: new Uint8Array(32).fill(0xcd),
          node: fake.node,
          usedTokens: createMemoryUsedTokenStore(),
          quotes: createQuoteBook({
            prices: PLACEHOLDER_QUOTE_TABLE,
            rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: clock.nowMs }),
            feeRatePpm: 100_000n,
            now: () => clock.nowMs,
            maxRateAgeMs: 120_000,
            validitySec: 60,
            isSimulated: true,
          }),
          now: () => clock.nowMs,
          randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
          budget: ledger,
        }),
        serveUse: echoUse,
        now: () => clock.nowMs,
        freeTries: {
          ledger,
          deviceKey: new Uint8Array(32).fill(9),
          serve: freeServe,
        },
        ...(hasOperator
          ? {
              operator: {
                token: OPERATOR_TOKEN,
                view: (nowMs: number, days: number) =>
                  buildOperatorView(ledger.snapshot(nowMs, days), { simulated: true }),
              },
            }
          : {}),
        ...(clientAddressHeader === undefined ? {} : { clientAddressHeader }),
      }),
    );
    return { url, lines, ledger, clock, fake, provider };
  }

  const chat = (url: string, headers: Record<string, string>, model = "test-model") =>
    fetch(`${url}/v1/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, prompt: "hi" }),
    });

  it("serves five free tries, then refuses the sixth with a message, holding nothing", async () => {
    const { url, fake, ledger, clock } = await start();
    for (const remaining of ["4", "3", "2", "1", "0"]) {
      const served = await chat(url, { "free-try-device": DEVICE });
      expect(served.status).toBe(200);
      expect(served.headers.get("x-free-tries-remaining")).toBe(remaining);
      expect((await readAnswer(served)).last).toMatchObject({ done: true, simulated: true });
    }
    const refused = await chat(url, { "free-try-device": DEVICE });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("www-authenticate")).toBeNull();
    expect(refused.headers.get("retry-after")).toBe("43200");
    const body = (await refused.json()) as { error: string; message: string; resumesAt: string };
    expect(body.error).toBe("FREE_TRIES_EXHAUSTED");
    expect(body.resumesAt).toBe("2026-12-08T00:00:00.000Z");
    expect(body.message).toContain("Nothing was charged");
    expect(body.message).toContain("Pay-If-Not-Free: 1");
    expect(fake.preimages.size).toBe(0);
    expect(ledger.snapshot(clock.nowMs, 1).caps.global.reserved).toBe(0);
  });

  it("answers the sixth try with a paid challenge when the client says it will pay", async () => {
    const { url } = await start({ freeTriesPerDevicePerDay: 0 });
    const paid = await chat(url, { "free-try-device": DEVICE, "pay-if-not-free": "1" });
    expect(paid.status).toBe(402);
    expect(paid.headers.get("www-authenticate")).toMatch(/^F402 token="/);
    expect(paid.headers.get("x-free-try-refused")).toBe("FREE_TRIES_EXHAUSTED");
    expect(paid.headers.get("x-free-tries-reset-at")).toBe("2026-12-08T00:00:00.000Z");
    expect(await paid.json()).toMatchObject({ error: "PAYMENT_REQUIRED" });
  });

  it("refuses a model that is not free with 400, or gives a paid challenge if asked", async () => {
    const { url } = await start({ freeTryModel: "another-model" });
    const refused = await chat(url, { "free-try-device": DEVICE });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: "FREE_TRY_MODEL_ONLY" });
    const paid = await chat(url, { "free-try-device": DEVICE, "pay-if-not-free": "1" });
    expect(paid.status).toBe(402);
    expect(paid.headers.get("x-free-try-refused")).toBe("FREE_TRY_MODEL_ONLY");
    expect(paid.headers.get("x-free-tries-reset-at")).toBeNull();
  });

  it("sends a retried free try that became a paid challenge back to that challenge", async () => {
    const { url, ledger, clock } = await start({ freeTryDailyCap: 1 });
    clock.nowMs = Date.UTC(2026, 11, 7, 23, 59);
    expect((await chat(url, { "free-try-device": "device-id-other-0123456789" })).status).toBe(200);
    const headers = {
      "free-try-device": DEVICE,
      "pay-if-not-free": "1",
      "idempotency-key": "free-k-paid",
    };
    const first = await chat(url, headers);
    expect(first.status).toBe(402);
    expect(first.headers.get("x-free-try-refused")).toBe("FREE_TRY_POOL_EXHAUSTED");
    // The reply was lost; by the retry a new UTC day has freed the pool.
    clock.nowMs += 120_000;
    const retry = await chat(url, headers);
    expect(retry.status).toBe(402);
    expect(retry.headers.get("www-authenticate")).toBe(first.headers.get("www-authenticate"));
    expect(retry.headers.get("x-free-try-refused")).toBe("FREE_TRY_POOL_EXHAUSTED");
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.freeUses ?? 0).toBe(0);
    // Without Pay-If-Not-Free nothing was issued, so the next request is decided again.
    const fresh = await chat(url, { "free-try-device": DEVICE, "idempotency-key": "free-k-new" });
    expect(fresh.status).toBe(200);
  });

  it("decides a not-free answer again when the client did not say it would pay", async () => {
    const { url } = await start({ freeTryDailyCap: 1 });
    expect((await chat(url, { "free-try-device": "device-id-other-0123456789" })).status).toBe(200);
    const headers = { "free-try-device": DEVICE, "idempotency-key": "free-k-ask" };
    expect((await chat(url, headers)).status).toBe(429);
    const paid = await chat(url, { ...headers, "pay-if-not-free": "1" });
    expect(paid.status).toBe(402);
  });

  it("answers a served free try's retry with 409 FREE_TRY_ALREADY_SERVED, no answer", async () => {
    const { url, ledger, clock } = await start();
    const headers = { "free-try-device": DEVICE, "idempotency-key": "free-k1" };
    const first = await chat(url, headers);
    expect(first.status).toBe(200);
    expect((await readAnswer(first)).text).toBe("echo hi");
    const retry = await chat(url, headers);
    expect(retry.status).toBe(409);
    const text = await retry.text();
    expect(JSON.parse(text)).toMatchObject({ error: "FREE_TRY_ALREADY_SERVED" });
    expect(text).not.toContain("echo");
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.freeUses).toBe(1);
    const next = await chat(url, { "free-try-device": DEVICE });
    expect(next.headers.get("x-free-tries-remaining")).toBe("3");
    const other = await fetch(`${url}/v1/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "test-model", prompt: "something else" }),
    });
    expect(other.status).toBe(400);
    expect(await other.json()).toEqual({ error: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("does not replay a failed free try: the retry is served and counted once", async () => {
    const { url, ledger, clock, provider } = await start();
    const headers = { "free-try-device": DEVICE, "idempotency-key": "free-k2" };
    provider.isDown = true;
    expect((await chat(url, headers)).status).toBe(503);
    provider.isDown = false;
    const retry = await chat(url, headers);
    expect(retry.status).toBe(200);
    expect(retry.headers.get("x-free-tries-remaining")).toBe("4");
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.freeUses).toBe(1);
  });

  it("refuses a client holding too many unpaid challenges with 429, and no invoice", async () => {
    const { url, fake } = await start({ unpaidChallengesPerClient: 2 });
    expect((await chat(url, {})).status).toBe(402);
    expect((await chat(url, {})).status).toBe(402);
    const refused = await chat(url, {});
    expect(refused.status).toBe(429);
    expect(refused.headers.get("www-authenticate")).toBeNull();
    expect(Number(refused.headers.get("retry-after"))).toBe(600);
    const body = (await refused.json()) as { error: string; message: string; resumesAt: string };
    expect(body.error).toBe("TOO_MANY_UNPAID");
    expect(body.message).toContain("Nothing was charged");
    expect(fake.preimages.size).toBe(2);
  });

  it("keys the unpaid limit by the last value of the trusted proxy header", async () => {
    const { url } = await start({ unpaidChallengesPerClient: 1 }, true, "x-forwarded-for");
    const from = (chain: string) => chat(url, { "x-forwarded-for": chain });
    expect((await from("203.0.113.1")).status).toBe(402);
    // The client wrote the first value; the proxy appended the last one, which is the same caller.
    expect((await from("198.51.100.9, 203.0.113.1")).status).toBe(429);
    expect((await from("203.0.113.2")).status).toBe(402);
  });

  it("keys the unpaid limit by the for= of a Forwarded header, whatever its port", async () => {
    const { url } = await start({ unpaidChallengesPerClient: 1 }, true, "forwarded");
    const from = (value: string) => chat(url, { forwarded: value });
    expect((await from('for="[2001:db8:aa:1::1]:4711";proto=https')).status).toBe(402);
    expect((await from('for="[2001:db8:aa:1::1]:51000"')).status).toBe(429);
    expect((await from("for=192.0.2.60:41000;by=203.0.113.43")).status).toBe(402);
    // The client wrote the first element; the proxy appended the last one, the same caller.
    expect((await from("for=198.51.100.9, For=192.0.2.60:42000")).status).toBe(429);
  });

  it("warns once when the client header holds no IP address, never logging it", async () => {
    const { url, lines } = await start({}, true, "forwarded");
    await chat(url, { forwarded: "for=unknown" });
    await chat(url, { forwarded: 'for="_hidden-proxy"' });
    const warnings = lines.filter((line) => line.includes("holds no IP address"));
    expect(warnings).toHaveLength(1);
    expect(lines.join("\n")).not.toContain("_hidden-proxy");
  });

  it("warns once when requests come from a local address and no client header is set", async () => {
    const { url, lines } = await start();
    await chat(url, {});
    await chat(url, {});
    const warnings = lines.filter((line) => line.includes("CLIENT_ADDRESS_HEADER is not set"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"level":"warn"');
  });

  it("counts every address in one IPv6 /64 as one client", async () => {
    const { url } = await start({ unpaidChallengesPerClient: 1 }, true, "x-forwarded-for");
    const from = (address: string) => chat(url, { "x-forwarded-for": address });
    expect((await from("2001:db8:aa:1::1")).status).toBe(402);
    expect((await from("2001:db8:aa:1::2")).status).toBe(429);
    expect((await from("2001:db8:aa:2::1")).status).toBe(402);
  });

  it("gives a free try back when serving fails, so the device keeps all five", async () => {
    const { url, ledger, clock, provider } = await start();
    provider.isDown = true;
    const failed = await chat(url, { "free-try-device": DEVICE });
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ error: "ANSWER_UNAVAILABLE" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.freeUses).toBe(0);
    provider.isDown = false;
    for (let i = 0; i < 5; i += 1) {
      expect((await chat(url, { "free-try-device": DEVICE })).status).toBe(200);
    }
    expect((await chat(url, { "free-try-device": DEVICE })).status).toBe(429);
  });

  it("counts a free try cut after part of its answer was sent", async () => {
    const { url, ledger, clock, provider } = await start();
    provider.breaksAfterDelta = true;
    const cut = await chat(url, { "free-try-device": DEVICE });
    expect(cut.status).toBe(200);
    expect((await readAnswer(cut)).last).toEqual({ error: "ANSWER_INTERRUPTED" });
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.freeUses).toBe(1);
    provider.breaksAfterDelta = false;
    const next = await chat(url, { "free-try-device": DEVICE });
    expect(next.headers.get("x-free-tries-remaining")).toBe("3");
  });

  it("refuses a malformed device id", async () => {
    const { url } = await start();
    const malformed = await chat(url, { "free-try-device": "short" });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toEqual({ error: "FREE_TRY_DEVICE_INVALID" });
  });

  it("answers a reached cap with 503, retry-after and no invoice", async () => {
    const { url } = await start({ defaultModelDailyCap: 0 });
    const refused = await chat(url, {});
    expect(refused.status).toBe(503);
    expect(refused.headers.get("www-authenticate")).toBeNull();
    expect(refused.headers.get("retry-after")).toBe("43200");
    expect(await refused.json()).toMatchObject({
      error: "MODEL_CAP_REACHED",
      resumesAt: "2026-12-08T00:00:00.000Z",
    });
    const global = await start({ globalDailyCap: 0 });
    expect(await (await chat(global.url, {})).json()).toMatchObject({ error: "DAILY_CAP_REACHED" });
  });

  it("allows free tries again after UTC midnight, with the sixth refused before it", async () => {
    const { url, clock } = await start();
    for (let i = 0; i < 5; i += 1) await chat(url, { "free-try-device": DEVICE });
    expect((await chat(url, { "free-try-device": DEVICE })).status).toBe(429);
    clock.nowMs = Date.UTC(2026, 11, 8, 0, 0, 0, 0);
    expect((await chat(url, { "free-try-device": DEVICE })).status).toBe(200);
  });

  it("refuses a chat request over the cap before any invoice, with a full 503", async () => {
    const { url, fake } = await start({ defaultModelDailyCap: 0 });
    const refused = await chat(url, {});
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("43200");
    expect(refused.headers.get("www-authenticate")).toBeNull();
    const body = (await refused.json()) as { error: string; message: string; resumesAt: string };
    expect(body.error).toBe("MODEL_CAP_REACHED");
    expect(body.resumesAt).toBe("2026-12-08T00:00:00.000Z");
    expect(body.message).toContain("Nothing was charged");
    expect(body.message).toContain(body.resumesAt);
    expect(fake.preimages.size).toBe(0);
  });

  it("refuses an image request over the cap before any hold invoice, with a full 503", async () => {
    const ledger = createUsageLedger({ limits: limits({ defaultModelDailyCap: 0 }) });
    const images = await startImages(ledger);
    const { response, body } = await images.create();
    expect(response.status).toBe(503);
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(body.error).toBe("MODEL_CAP_REACHED");
    expect(body.resumesAt).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
    expect(body.message).toContain("Nothing was charged");
    expect(images.statuses.size).toBe(0);
  });

  it("serves a paid token after the cap filled, and counts the use", async () => {
    const { url, fake, ledger, clock } = await start({ defaultModelDailyCap: 1 });
    const challenged = await chat(url, {});
    expect(challenged.status).toBe(402);
    const token = /^F402 token="([0-9a-f]+)"/.exec(
      challenged.headers.get("www-authenticate") ?? "",
    )?.[1];
    // The cap is full now: a new request is refused, the paid one is not.
    expect((await chat(url, {})).status).toBe(503);
    const [hash, preimage] = [...fake.preimages][0] ?? ["", new Uint8Array()];
    fake.statuses.set(hash, "Paid");
    const served = await fetch(`${url}/v1/chat`, {
      method: "POST",
      headers: { authorization: `F402 ${token ?? ""}:${Buffer.from(preimage).toString("hex")}` },
      body: JSON.stringify({ model: "test-model", prompt: "hi" }),
    });
    expect(served.status).toBe(200);
    expect((await readAnswer(served)).text).toBe("echo hi");
    expect(ledger.snapshot(clock.nowMs, 1).days[0]?.paidUses).toBe(1);
  });

  it("still answers 402 to a request without the free-try header", async () => {
    const { url } = await start();
    expect((await chat(url, {})).status).toBe(402);
  });

  it("serves exactly five of twenty simultaneous free tries of a device, no invoice", async () => {
    const { url, fake, ledger, clock } = await start();
    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, index) =>
        fetch(`${url}/v1/chat`, {
          method: "POST",
          headers: { "free-try-device": DEVICE },
          body: JSON.stringify({ model: "test-model", prompt: `try ${String(index)}` }),
        }),
      ),
    );
    const served = responses.filter((response) => response.status === 200);
    const refused = responses.filter((response) => response.status !== 200);
    expect(served).toHaveLength(5);
    for (const response of served) {
      expect((await readAnswer(response)).last).toMatchObject({ done: true });
    }
    expect(refused).toHaveLength(15);
    for (const response of refused) {
      expect(response.status).toBe(429);
      expect(await response.json()).toMatchObject({ error: "FREE_TRIES_EXHAUSTED" });
    }
    expect(fake.preimages.size).toBe(0);
    expect(ledger.snapshot(clock.nowMs, 1).caps.global.reserved).toBe(0);
  });

  it("has no operator route when no token is set", async () => {
    const { url } = await start({}, false);
    expect((await fetch(`${url}/operator/spending`)).status).toBe(404);
  });

  it("refuses a wrong or missing operator token, and never logs the token", async () => {
    const { url, lines } = await start();
    for (const headers of [{}, { authorization: "Bearer wrong" }]) {
      const refused = await fetch(`${url}/operator/spending`, { headers });
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: "OPERATOR_TOKEN_INVALID" });
    }
    await fetch(`${url}/operator/spending`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(lines.join("\n")).not.toContain(OPERATOR_TOKEN);
  });

  it("shows uses per model per day to the operator, without device data", async () => {
    const { url, ledger } = await start();
    await chat(url, { "free-try-device": DEVICE });
    ledger.commit("t1", "test-model", NOW_MS);
    const view = await fetch(`${url}/operator/spending?days=2`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(view.status).toBe(200);
    const text = await view.text();
    const body = JSON.parse(text) as {
      simulated: boolean;
      days: { day: string; models: unknown }[];
    };
    expect(body.simulated).toBe(true);
    expect(body.days).toHaveLength(2);
    expect(body.days[0]?.models).toEqual({ "test-model": { paidUses: 1, freeUses: 1 } });
    expect(text).not.toContain(DEVICE);
    const bad = await fetch(`${url}/operator/spending?days=40`, {
      headers: { authorization: `Bearer ${OPERATOR_TOKEN}` },
    });
    expect(bad.status).toBe(400);
  });
});

describe("GET /v1/routes", () => {
  const ROUTE = {
    resellerPubkey: "029d9e867269d6ea0643b035c7e82778c816661aa4a71626547584543b1f18c981",
    chatChannelOutpoint: `0x${"1".repeat(64)}00000000`,
    holdChannelOutpoint: `0x${"2".repeat(64)}00000000`,
    isShared: false,
  };

  async function startRoutes(channelRoutes?: () => Promise<ChannelRoutesResult>) {
    return listen(
      createServiceServer({
        logger: captureLogger().logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: testGate(fakeInvoiceNode().node),
        serveUse: echoUse,
        ...(channelRoutes === undefined ? {} : { channelRoutes }),
      }),
    );
  }

  it("lists the chat and hold channel of each reseller, never cached", async () => {
    const url = await startRoutes(() => Promise.resolve({ ok: [ROUTE] }));
    const response = await fetch(`${url}/v1/routes`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ routes: [ROUTE] });
  });

  it("answers 503 with retry-after when the node cannot list its channels", async () => {
    const url = await startRoutes(() => Promise.resolve({ wait: "ROUTES_UNAVAILABLE" }));
    const response = await fetch(`${url}/v1/routes`);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(await response.json()).toEqual({ error: "ROUTES_UNAVAILABLE" });
  });

  it("does not exist without channel routes, and only answers GET", async () => {
    const withoutRoutes = await startRoutes();
    expect((await fetch(`${withoutRoutes}/v1/routes`)).status).toBe(404);
    const withRoutes = await startRoutes(() => Promise.resolve({ ok: [] }));
    expect((await fetch(`${withRoutes}/v1/routes`, { method: "POST" })).status).toBe(404);
  });
});

describe("response headers and cross-origin rules", () => {
  const ORIGIN = "https://evil.example";
  const CORS_HEADERS = [
    "access-control-allow-origin",
    "access-control-allow-methods",
    "access-control-allow-headers",
    "access-control-allow-credentials",
  ];

  async function startWithQuotes(): Promise<string> {
    const fake = fakeInvoiceNode();
    return listen(
      createServiceServer({
        logger: captureLogger().logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: testGate(fake.node),
        serveUse: echoUse,
        quotes: createQuoteBook({
          prices: PLACEHOLDER_QUOTE_TABLE,
          rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() - 1 }),
          feeRatePpm: 100_000n,
          now: () => Date.now(),
          maxRateAgeMs: 120_000,
          validitySec: 60,
          isSimulated: true,
        }),
      }),
    );
  }

  it("sends no CORS header to any origin, and answers a preflight with 404", async () => {
    const service = await startWithQuotes();
    const preflight = await fetch(`${service}/v1/chat`, {
      method: "OPTIONS",
      headers: {
        origin: ORIGIN,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization",
      },
    });
    expect(preflight.status).toBe(404);
    for (const name of CORS_HEADERS) expect(preflight.headers.get(name)).toBeNull();
    const responses = [
      await fetch(`${service}/v1/chat`, {
        method: "POST",
        headers: { origin: ORIGIN },
        body: CHAT_BODY,
      }),
      await fetch(`${service}/v1/quotes`, { headers: { origin: ORIGIN } }),
      await fetch(`${service}/health`, { headers: { origin: ORIGIN } }),
    ];
    expect(responses.map((response) => response.status)).toEqual([402, 200, 200]);
    for (const response of responses) {
      for (const name of CORS_HEADERS) expect(response.headers.get(name)).toBeNull();
    }
  });

  it("marks every response nosniff: JSON, 402, 404, answer stream and image bytes", async () => {
    const service = await startWithQuotes();
    const chat = await startChat();
    const { response: challenged, token, invoice } = await chat.challenge();
    const answer = await chat.post({ authorization: `F402 ${token}:${chat.pay(invoice)}` });
    const failing = await startService(
      () => Promise.reject(new Error("probe broke")),
      captureLogger().logger,
    );
    const images = await startImages();
    const image = await images.create();
    const preimage = await images.deliver(image.hash);
    const responses = [
      await fetch(`${service}/health`),
      await fetch(`${service}/nowhere`),
      challenged,
      answer,
      await fetch(`${failing}/health`),
      await images.content(image.hash, `F402 ${image.token}:${preimage}`),
    ];
    expect(responses.map((response) => response.status)).toEqual([200, 404, 402, 200, 500, 200]);
    expect(answer.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
    expect(responses.at(-1)?.headers.get("content-type")).toBe("image/png");
    for (const response of responses) {
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      await response.arrayBuffer();
    }
  });
});

describe("credit routes", () => {
  const KEY_BYTES = new Uint8Array(32).fill(5);
  const CREDIT_KEY = formatCreditKey(KEY_BYTES);
  const ACCOUNT = creditAccountId(KEY_BYTES);
  const IMAGE_BODY = JSON.stringify({ model: "test-image-model", prompt: "a private prompt" });

  async function startCredit(
    options: {
      readonly provider?: ChatProvider;
      readonly generate?: ImageGenerator;
      readonly limits?: Partial<LedgerLimits>;
      readonly topUpLimits?: TopUpLimits;
      readonly moderation?: Moderation;
    } = {},
  ) {
    const fake = fakeInvoiceNode();
    const ledger = createCreditLedger(
      options.topUpLimits === undefined ? {} : { limits: options.topUpLimits },
    );
    const budget = createUsageLedger({
      limits: {
        freeTriesPerDevicePerDay: 5,
        freeTryDailyCap: 100,
        freeTryModel: "test-model",
        modelDailyCaps: new Map(),
        defaultModelDailyCap: 100,
        globalDailyCap: 100,
        maxDevicesPerDay: 100,
        unpaidChallengesPerClient: 100,
        ...options.limits,
      },
    });
    const quotes = createQuoteBook({
      prices: PLACEHOLDER_QUOTE_TABLE,
      rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() - 1 }),
      feeRatePpm: 100_000n,
      now: Date.now,
      maxRateAgeMs: 120_000,
      validitySec: 60,
      isSimulated: true,
    });
    const randomBytes = (size: number) => crypto.getRandomValues(new Uint8Array(size));
    const spenderFor = (prices: QuoteTable) =>
      createCreditSpender({ ledger, prices, budget, holdMs: 600_000, now: Date.now, randomBytes });
    const gateway = gatewayOf(options.provider ?? echoProvider);
    const service = await listen(
      createServiceServer({
        logger: captureLogger().logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: testGate(fake.node),
        serveUse: echoUse,
        ...(options.moderation === undefined ? {} : { moderation: options.moderation }),
        credit: {
          ledger,
          topUps: createCreditTopUps({
            ledger,
            node: fake.node,
            quotes,
            capUsdCents: 1000n,
            now: Date.now,
            randomBytes,
            save: () => Promise.resolve(true),
          }),
          chat: spenderFor(PLACEHOLDER_QUOTE_TABLE),
          serveChat: (request, sink, signal) => gateway.answer(request, sink, signal),
          images: {
            spender: spenderFor(PLACEHOLDER_IMAGE_QUOTE_TABLE),
            generate: options.generate ?? createSimulatedImageGenerator(),
            timeoutMs: 5000,
          },
          capUsdCents: 1000n,
          isSimulated: true,
        },
      }),
    );
    const json = (path: string, body: unknown) =>
      fetch(`${service}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const topUp = async (valueUsdCents: string, redemptionId = "1".repeat(64)) => {
      const issued = await json("/v1/credit/topups", {
        accountId: ACCOUNT,
        valueUsdCents,
        redemptionId,
      });
      const body = (await issued.json()) as Record<string, string>;
      return { status: issued.status, body };
    };
    const redeem = async (valueUsdCents: string, redemptionId?: string) => {
      const { body } = await topUp(valueUsdCents, redemptionId);
      fake.statuses.set(body.paymentHash ?? "", "Paid");
      return json(`/v1/credit/topups/${body.paymentHash ?? ""}/confirm`, {});
    };
    const withKey = (path: string, body: string, creditKey = CREDIT_KEY) =>
      fetch(`${service}${path}`, {
        method: "POST",
        headers: { authorization: `Credit ${creditKey}` },
        body,
      });
    const balance = async () => {
      const response = await fetch(`${service}/v1/credit`, {
        headers: { authorization: `Credit ${CREDIT_KEY}` },
      });
      return ((await response.json()) as { balanceUsdMicros: string }).balanceUsdMicros;
    };
    return { service, fake, budget, json, topUp, redeem, withKey, balance };
  }

  it("shows a redeemed top-up as the balance, held by PayAsYouAsk", async () => {
    const credit = await startCredit();
    const { status, body } = await credit.topUp("500");
    expect(status).toBe(201);
    expect(body).toMatchObject({
      valueUsdCents: "500",
      amountShannons: "50000000000",
      heldBy: "PayAsYouAsk",
    });
    expect(body.paymentHash).toMatch(/^0x[0-9a-f]{64}$/);
    credit.fake.statuses.set(body.paymentHash ?? "", "Paid");
    const confirmed = await credit.json(`/v1/credit/topups/${body.paymentHash ?? ""}/confirm`, {});
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({
      status: "credited",
      balanceUsdMicros: "5000000",
      heldBy: "PayAsYouAsk",
    });
    const view = await fetch(`${credit.service}/v1/credit`, {
      headers: { authorization: `Credit ${CREDIT_KEY}` },
    });
    expect(view.status).toBe(200);
    expect(await view.json()).toMatchObject({
      heldBy: "PayAsYouAsk",
      balanceUsdMicros: "5000000",
      reservedUsdMicros: "0",
      pendingTopUpUsdMicros: "0",
      capUsdCents: "1000",
      history: [{ kind: "topup", amountUsdMicros: "5000000", balanceAfterUsdMicros: "5000000" }],
      simulated: true,
    });
  });

  it("refuses a top-up beyond the cap with CREDIT_CAP_REACHED and no invoice", async () => {
    const credit = await startCredit();
    await credit.redeem("600");
    const refused = await credit.topUp("500", "2".repeat(64));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: "CREDIT_CAP_REACHED" });
    expect(credit.fake.created).toHaveLength(1);
  });

  it("refuses a malformed top-up body with the field's code", async () => {
    const credit = await startCredit();
    const body = { accountId: ACCOUNT, valueUsdCents: "500", redemptionId: "1".repeat(64) };
    const cases: [unknown, string][] = [
      [{ ...body, accountId: "nope" }, "ACCOUNT_INVALID"],
      [{ ...body, valueUsdCents: 500 }, "CREDIT_VALUE_INVALID"],
      [{ ...body, valueUsdCents: "0" }, "CREDIT_VALUE_INVALID"],
      [{ ...body, redemptionId: "x" }, "REDEMPTION_ID_INVALID"],
    ];
    for (const [request, code] of cases) {
      const response = await credit.json("/v1/credit/topups", request);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: code });
    }
    const unknown = await credit.json(`/v1/credit/topups/0x${"f".repeat(64)}/confirm`, {});
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "TOPUP_UNKNOWN" });
  });

  it("answers 503 PAYMENT_UNCONFIRMED with Retry-After while the top-up is unpaid", async () => {
    const credit = await startCredit();
    const { body } = await credit.topUp("500");
    const waiting = await credit.json(`/v1/credit/topups/${body.paymentHash ?? ""}/confirm`, {});
    expect(waiting.status).toBe(503);
    expect(waiting.headers.get("retry-after")).toBe("2");
    expect(await waiting.json()).toEqual({ error: "PAYMENT_UNCONFIRMED" });
  });

  it("deducts exactly 1 cent for a served chat use, said in the done line", async () => {
    const credit = await startCredit();
    await credit.redeem("500");
    const response = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-credit-held-by")).toBe("PayAsYouAsk");
    expect(response.headers.get("x-credit-price-usd-micros")).toBe("10000");
    expect(response.headers.get("x-credit-charged-usd-micros")).toBeNull();
    const answer = await readAnswer(response);
    expect(answer.text).toBe("echo a private prompt");
    expect(answer.last).toMatchObject({
      done: true,
      chargedUsdMicros: "10000",
      heldBy: "PayAsYouAsk",
    });
    expect(await credit.balance()).toBe("4990000");
    const view = await fetch(`${credit.service}/v1/credit`, {
      headers: { authorization: `Credit ${CREDIT_KEY}` },
    });
    expect(((await view.json()) as { history: unknown[] }).history.at(-1)).toMatchObject({
      kind: "use",
      amountUsdMicros: "10000",
      model: "test-model",
    });
  });

  it("deducts 4 cents for a delivered image and sends its bytes held by PayAsYouAsk", async () => {
    const credit = await startCredit();
    await credit.redeem("500");
    const response = await credit.withKey("/v1/images", IMAGE_BODY);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-credit-held-by")).toBe("PayAsYouAsk");
    expect(response.headers.get("x-credit-charged-usd-micros")).toBe("40000");
    expect(response.headers.get("x-simulated")).toBe("true");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect(await credit.balance()).toBe("4960000");
  });

  it("charges nothing for a refused or failed image", async () => {
    let mode: "refuse" | "throw" = "refuse";
    const credit = await startCredit({
      generate: () =>
        mode === "refuse"
          ? Promise.resolve({ refuse: "CONTENT_REFUSED" })
          : Promise.reject(new Error("generator down")),
    });
    await credit.redeem("500");
    const refused = await credit.withKey("/v1/images", IMAGE_BODY);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ error: "CONTENT_REFUSED" });
    mode = "throw";
    const failed = await credit.withKey("/v1/images", IMAGE_BODY);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ error: "IMAGE_NOT_DELIVERED" });
    expect(await credit.balance()).toBe("5000000");
  });

  it("charges nothing when the provider fails before the first delta", async () => {
    const credit = await startCredit({
      provider: async function* down() {
        await Promise.resolve();
        yield* [];
        throw new ChatProviderError("PROVIDER_UNAVAILABLE");
      },
    });
    await credit.redeem("500");
    const response = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: "ANSWER_UNAVAILABLE" });
    expect(await credit.balance()).toBe("5000000");
  });

  it("charges nothing for an answer cut mid-stream", async () => {
    const credit = await startCredit({
      provider: async function* breaks() {
        await Promise.resolve();
        yield { delta: "echo " };
        throw new ChatProviderError("PROVIDER_UNAVAILABLE");
      },
    });
    await credit.redeem("500");
    const response = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(response.status).toBe(200);
    expect((await readAnswer(response)).last).toEqual({
      error: "ANSWER_INTERRUPTED",
      notCharged: true,
    });
    expect(await credit.balance()).toBe("5000000");
  });

  it("charges nothing when the client disconnects during the answer", async () => {
    let isAborted: () => void = () => undefined;
    const aborted = new Promise<void>((resolve) => {
      isAborted = resolve;
    });
    const credit = await startCredit({
      provider: async function* slow(_request, signal) {
        yield { delta: "echo " };
        await new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => {
            resolve();
          });
        });
        isAborted();
        throw new ChatProviderError("PROVIDER_UNAVAILABLE");
      },
    });
    await credit.redeem("500");
    const controller = new AbortController();
    const response = await fetch(`${credit.service}/v1/chat`, {
      method: "POST",
      headers: { authorization: `Credit ${CREDIT_KEY}` },
      body: CHAT_BODY,
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    controller.abort();
    await aborted;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await credit.balance()).toBe("5000000");
  });

  it("refuses 402 CREDIT_INSUFFICIENT with no provider call and no cap unit held", async () => {
    let calls = 0;
    const credit = await startCredit({
      provider: async function* counted(request, signal) {
        calls += 1;
        yield* echoProvider(request, signal);
      },
    });
    await credit.redeem("1");
    expect((await credit.withKey("/v1/chat", CHAT_BODY)).status).toBe(200);
    const refused = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(refused.status).toBe(402);
    expect(await refused.json()).toMatchObject({ error: "CREDIT_INSUFFICIENT" });
    expect(calls).toBe(1);
    expect(credit.budget.snapshot(Date.now(), 1).caps.global.reserved).toBe(0);
  });

  it("refuses a malformed key and an account never credited with 401", async () => {
    const credit = await startCredit();
    const malformed = await credit.withKey("/v1/chat", CHAT_BODY, "x");
    expect(malformed.status).toBe(401);
    expect(await malformed.json()).toEqual({ error: "CREDIT_KEY_INVALID" });
    const unknown = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toEqual({ error: "CREDIT_ACCOUNT_UNKNOWN" });
    const withoutKey = await fetch(`${credit.service}/v1/credit`);
    expect(withoutKey.status).toBe(401);
    expect(await withoutKey.json()).toEqual({ error: "CREDIT_KEY_INVALID" });
  });

  it("refuses 429 TOO_MANY_UNPAID to a client holding too many unpaid top-ups", async () => {
    const credit = await startCredit({ topUpLimits: { unpaidPerClient: 1, unpaidMax: 10 } });
    expect((await credit.topUp("100", "1".repeat(64))).status).toBe(201);
    const refused = await credit.topUp("100", "2".repeat(64));
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ error: "TOO_MANY_UNPAID" });
    expect(refused.body.resumesAt).toEqual(expect.any(String));
    expect(credit.fake.created).toHaveLength(1);
  });

  it("answers 503 SERVICE_BUSY once the maximum of unpaid top-ups is held", async () => {
    const credit = await startCredit({ topUpLimits: { unpaidPerClient: 10, unpaidMax: 1 } });
    expect((await credit.topUp("100", "1".repeat(64))).status).toBe(201);
    const busy = await credit.topUp("100", "2".repeat(64));
    expect(busy).toEqual({ status: 503, body: { error: "SERVICE_BUSY" } });
  });

  it("answers 503 MODEL_CAP_REACHED before any credit is held", async () => {
    const credit = await startCredit({ limits: { defaultModelDailyCap: 0 } });
    await credit.redeem("500");
    const refused = await credit.withKey("/v1/chat", CHAT_BODY);
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ error: "MODEL_CAP_REACHED" });
    expect(await credit.balance()).toBe("5000000");
  });

  it("serves one of two concurrent uses on a balance of 1 cent", async () => {
    const credit = await startCredit();
    await credit.redeem("1");
    const responses = await Promise.all([
      credit.withKey("/v1/chat", CHAT_BODY),
      credit.withKey("/v1/chat", CHAT_BODY),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 402]);
    await Promise.all(responses.map((response) => response.arrayBuffer()));
    expect(await credit.balance()).toBe("0");
  });

  it("still takes the F402 path for Authorization: F402", async () => {
    const credit = await startCredit();
    const response = await fetch(`${credit.service}/v1/chat`, {
      method: "POST",
      headers: { authorization: "F402 not-a-token:00" },
      body: CHAT_BODY,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "TOKEN_MALFORMED" });
  });

  it("charges no credit for a chat or image prompt refused by moderation", async () => {
    const credit = await startCredit({ moderation: refuseAll });
    await credit.redeem("500");
    for (const [path, body] of [
      ["/v1/chat", CHAT_BODY],
      ["/v1/images", IMAGE_BODY],
    ] as const) {
      const refused = await credit.withKey(path, body);
      expect(refused.status).toBe(422);
      expect(await refused.json()).toMatchObject({ error: "CONTENT_REFUSED", category: "hate" });
    }
    expect(await credit.balance()).toBe("5000000");
  });

  it("has no credit routes when the credit option is not given", async () => {
    const service = await startService(() => Promise.resolve("reachable"), captureLogger().logger);
    expect((await fetch(`${service}/v1/credit`)).status).toBe(404);
    const topUp = await fetch(`${service}/v1/credit/topups`, { method: "POST", body: "{}" });
    expect(topUp.status).toBe(404);
  });
});

describe("moderation before charging", () => {
  const REFUSED_BODY = JSON.stringify({ model: "test-model", prompt: "refuse me" });
  const moderation: Moderation = (prompt) =>
    Promise.resolve(
      prompt === "refuse me"
        ? { refuse: "CONTENT_REFUSED", category: "violence" }
        : { allow: true },
    );

  it("refuses a chat prompt with its category and creates no invoice", async () => {
    const chat = await startChat(echoUse, moderation);
    const refused = await chat.post({}, REFUSED_BODY);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      error: "CONTENT_REFUSED",
      category: "violence",
      message: "This request was refused by moderation (violence). Not charged.",
    });
    expect(chat.preimages.size).toBe(0);
    expect(chat.lines.join("\n")).not.toContain("refuse me");
  });

  it("issues the usual challenge for an allowed prompt", async () => {
    const chat = await startChat(echoUse, moderation);
    const { response } = await chat.challenge();
    expect(response.status).toBe(402);
    expect(chat.preimages.size).toBe(1);
  });

  it("refuses with MODERATION_UNAVAILABLE and no invoice when the check fails", async () => {
    const failing: Moderation = () => Promise.reject(new ModerationUnavailableError());
    const chat = await startChat(echoUse, failing);
    const response = await chat.post();
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("2");
    expect(await response.json()).toMatchObject({ error: "MODERATION_UNAVAILABLE" });
    expect(chat.preimages.size).toBe(0);
  });

  it("serves a paid token without checking its prompt a second time", async () => {
    let checks = 0;
    const counting: Moderation = (prompt) => {
      checks += 1;
      return moderation(prompt);
    };
    const chat = await startChat(echoUse, counting);
    const { token, invoice } = await chat.challenge();
    const served = await chat.post({ authorization: `F402 ${token}:${chat.pay(invoice)}` });
    expect(served.status).toBe(200);
    expect((await readAnswer(served)).text).toBe("echo a private prompt");
    expect(checks).toBe(1);
  });

  it("refuses an image prompt before any hold invoice", async () => {
    const images = await startImages(undefined, refuseAll);
    const { response, body } = await images.create();
    expect(response.status).toBe(422);
    expect(body).toMatchObject({ error: "CONTENT_REFUSED", category: "hate" });
    expect(images.created).toHaveLength(0);
  });
});

describe("shared apps", () => {
  async function startShares(moderation?: Moderation) {
    let counter = 0;
    const store = createShareStore({
      limits: { ...DEFAULT_SHARE_LIMITS, maxBytes: 2000, perClientPerHour: 3 },
      now: () => 1_800_000_000_000,
      randomId: () => `shared-app-${String((counter += 1)).padStart(11, "0")}`,
      files: MEMORY_SHARE_FILES,
    });
    const service = await listen(
      createServiceServer({
        logger: captureLogger().logger,
        probeNode: () => Promise.resolve("reachable"),
        gate: testGate(fakeInvoiceNode().node),
        serveUse: echoUse,
        shares: store,
        ...(moderation === undefined ? {} : { moderation }),
      }),
    );
    const share = (body: string) =>
      fetch(`${service}/v1/shares`, { method: "POST", body, headers: { "x-test": "1" } });
    return { service, share };
  }

  const APP = "<!doctype html><html><body><h1>My app</h1></body></html>";

  it("keeps a page and serves it sandboxed, with no origin, labelled as someone's app", async () => {
    const { service, share } = await startShares();
    const created = await share(JSON.stringify({ html: APP }));
    expect(created.status).toBe(201);
    const { id, expiresAtMs } = (await created.json()) as { id: string; expiresAtMs: number };
    expect(id).toBe("shared-app-00000000001");
    expect(expiresAtMs).toBe(1_800_000_000_000 + DEFAULT_SHARE_LIMITS.ttlMs);
    const page = await fetch(`${service}/v1/shares/${id}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const policy = page.headers.get("content-security-policy") ?? "";
    expect(policy).toMatch(/^sandbox allow-scripts /);
    expect(policy).not.toContain("allow-same-origin");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await page.text();
    expect(html).toContain("<h1>My app</h1>");
    expect(html).toContain("data-shared-app-label");
    expect(html.indexOf("data-shared-app-label")).toBeLessThan(html.indexOf("</body>"));
  });

  it("answers 404 for an unknown or malformed id", async () => {
    const { service } = await startShares();
    expect((await fetch(`${service}/v1/shares/shared-app-00000000099`)).status).toBe(404);
    expect((await fetch(`${service}/v1/shares/..%2F..%2Fetc`)).status).toBe(404);
  });

  it("refuses a bad body, a page too large, and a client sharing too often", async () => {
    const { share } = await startShares();
    const invalid = await share("not json");
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: "BODY_INVALID" });
    const large = await share(JSON.stringify({ html: "x".repeat(2001) }));
    expect(large.status).toBe(413);
    expect(await large.json()).toEqual({ error: "SHARE_TOO_LARGE" });
    for (let index = 0; index < 3; index += 1) {
      expect((await share(JSON.stringify({ html: APP }))).status).toBe(201);
    }
    const limited = await share(JSON.stringify({ html: APP }));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "SHARE_RATE_LIMITED" });
  });

  it("screens the page's text with moderation before keeping it", async () => {
    const seen: string[] = [];
    const moderation: Moderation = (text) => {
      seen.push(text);
      return Promise.resolve({ refuse: "CONTENT_REFUSED", category: "hate" });
    };
    const { share } = await startShares(moderation);
    const refused = await share(JSON.stringify({ html: APP }));
    expect(refused.status).toBe(422);
    expect(seen[0]).toContain("My app");
    expect(seen[0]).not.toContain("<h1>");
  });
});

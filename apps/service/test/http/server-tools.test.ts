import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { afterEach, describe, expect, it } from "vitest";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import { PLACEHOLDER_QUOTE_TABLE, type QuoteTable } from "#src/pricing/quote.ts";
import { createServiceServer } from "#src/http/server.ts";
import { toolQuoteTable, type Tool, type ToolOutput } from "#src/tools/tools.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

const ROOT_KEY = new Uint8Array(32).fill(0xcd);
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

function fakeInvoiceNode() {
  const preimages = new Map<string, Uint8Array>();
  const statuses = new Map<string, CkbInvoiceStatus>();
  const node: InvoiceNode = {
    createInvoice({ preimage, priceShannons }) {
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
      const status = statuses.get(`0x${Buffer.from(paymentHash).toString("hex")}`);
      return status === undefined
        ? Promise.reject(new FiberRpcError("RPC_ERROR", "invoice not found"))
        : Promise.resolve(status);
    },
  };
  return { node, preimages, statuses };
}

function gateFor(node: InvoiceNode, prices: QuoteTable) {
  const book = createQuoteBook({
    prices,
    // 1 US cent per CKB.
    rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() - 1_000 }),
    feeRatePpm: 100_000n,
    now: Date.now,
    maxRateAgeMs: 120_000,
    validitySec: 60,
    isSimulated: false,
  });
  const gate = createF402Gate({
    f402RootKey: ROOT_KEY,
    node,
    usedTokens: createMemoryUsedTokenStore(),
    quotes: book,
    now: Date.now,
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
  });
  return { gate, book };
}

function echoTool(runs: { count: number; failNext: boolean }): Tool {
  return {
    name: "echo-tool",
    description: "Echoes its text.",
    inputSchema: { type: "object", properties: { text: { type: "string" } } },
    priceUsdMicros: 1_000n,
    prepare: (input) => {
      const text = (input as Record<string, unknown> | undefined)?.text;
      if (typeof text !== "string") {
        return Promise.resolve({ refuse: "INPUT_INVALID", message: "Needs text. Not charged." });
      }
      return Promise.resolve({
        ok: {
          run: (): Promise<ToolOutput> => {
            runs.count += 1;
            if (runs.failNext) {
              runs.failNext = false;
              return Promise.reject(new Error("tool broke"));
            }
            return Promise.resolve({ echoed: text });
          },
        },
      });
    },
  };
}

async function startTools() {
  const fake = fakeInvoiceNode();
  const runs = { count: 0, failNext: false };
  const tool = echoTool(runs);
  const tools = gateFor(fake.node, toolQuoteTable([tool]));
  const chat = gateFor(fake.node, PLACEHOLDER_QUOTE_TABLE);
  const lines: string[] = [];
  const server = createServiceServer({
    logger: createLogger({ secrets: [], write: (line) => lines.push(line) }),
    probeNode: () => Promise.resolve("reachable"),
    gate: chat.gate,
    serveUse: () => Promise.reject(new Error("no chat here")),
    tools: { gate: tools.gate, book: tools.book, list: [tool] },
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const call = (body: string, headers: Record<string, string> = {}, path = "/v1/tools/echo-tool") =>
    fetch(`${base}${path}`, { method: "POST", headers, body });
  const challenge = async (body = '{"text":"hi"}', path?: string) => {
    const response = await call(body, {}, path);
    const match = /^F402 token="([0-9a-f]+)", invoice="([^"]+)"$/.exec(
      response.headers.get("www-authenticate") ?? "",
    );
    if (match?.[1] === undefined || match[2] === undefined) throw new Error("no F402 challenge");
    return { response, token: match[1], invoice: match[2] };
  };
  const pay = (invoice: string): string => {
    const hash = [...fake.preimages.keys()].find((key) => invoice.includes(key.slice(2, 40)));
    const preimage = hash === undefined ? undefined : fake.preimages.get(hash);
    if (hash === undefined || preimage === undefined) throw new Error("unknown invoice");
    fake.statuses.set(hash, "Paid");
    return Buffer.from(preimage).toString("hex");
  };
  return { base, call, challenge, pay, runs, lines, preimages: fake.preimages };
}

describe("GET /v1/tools", () => {
  it("lists each tool with its description, input schema and price in dollars and CKB", async () => {
    const { base } = await startTools();
    const response = await fetch(`${base}/v1/tools`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      simulated: false,
      tools: [
        {
          name: "echo-tool",
          model: "echo-tool",
          kind: "tool",
          description: "Echoes its text.",
          inputSchema: { type: "object", properties: { text: { type: "string" } } },
          priceUsdMicros: "1000",
          // 0.1 US cent at 1 cent per CKB: 0.1 CKB, and a 10% routing fee on top.
          priceShannons: "10000000",
          feeShannons: "1000000",
          totalShannons: "11000000",
          rate: "1000000",
          quotedAtMs: expect.any(Number) as number,
          validUntilMs: expect.any(Number) as number,
        },
      ],
    });
  });
});

describe("POST /v1/tools/<name>", () => {
  it("answers an unpaid call with 402 and an F402 challenge at the tool's price", async () => {
    const tools = await startTools();
    const { response } = await tools.challenge();
    expect(response.status).toBe(402);
    expect(await response.json()).toMatchObject({
      error: "PAYMENT_REQUIRED",
      priceShannons: "10000000",
      totalShannons: "11000000",
    });
    expect(tools.runs.count).toBe(0);
  });

  it("runs a paid call once and refuses the same token again", async () => {
    const tools = await startTools();
    const { token, invoice } = await tools.challenge();
    const authorization = `F402 ${token}:${tools.pay(invoice)}`;
    const served = await tools.call('{"text":"hi"}', { authorization });
    expect(served.status).toBe(200);
    expect(await served.json()).toEqual({
      tool: "echo-tool",
      paymentHash: expect.stringMatching(/^[0-9a-f]{64}$/) as string,
      output: { echoed: "hi" },
    });
    const again = await tools.call('{"text":"hi"}', { authorization });
    expect(again.status).toBe(401);
    expect(await again.json()).toEqual({ error: "TOKEN_REUSED" });
    expect(tools.runs.count).toBe(1);
  });

  it("refuses a preimage that does not match with 401, running nothing", async () => {
    const tools = await startTools();
    const { token } = await tools.challenge();
    const response = await tools.call('{"text":"hi"}', {
      authorization: `F402 ${token}:${"ab".repeat(32)}`,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "PREIMAGE_MISMATCH" });
    expect(tools.runs.count).toBe(0);
  });

  it("answers 503 TOOL_UNAVAILABLE when the run fails, then serves the same token", async () => {
    const tools = await startTools();
    const { token, invoice } = await tools.challenge();
    const authorization = `F402 ${token}:${tools.pay(invoice)}`;
    tools.runs.failNext = true;
    const failed = await tools.call('{"text":"hi"}', { authorization });
    expect(failed.status).toBe(503);
    expect(failed.headers.get("retry-after")).toBe("2");
    expect(await failed.json()).toMatchObject({ error: "TOOL_UNAVAILABLE" });
    const served = await tools.call('{"text":"hi"}', { authorization });
    expect(served.status).toBe(200);
  });

  it("refuses a bad input or body with 400 before any invoice", async () => {
    const tools = await startTools();
    const refused = await tools.call('{"other":1}');
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "INPUT_INVALID",
      message: "Needs text. Not charged.",
    });
    const broken = await tools.call("{not json");
    expect(await broken.json()).toEqual({ error: "BODY_INVALID" });
    const badKey = await tools.call('{"text":"hi"}', { "idempotency-key": "bad key!" });
    expect(await badKey.json()).toEqual({ error: "IDEMPOTENCY_KEY_INVALID" });
    expect(tools.preimages.size).toBe(0);
  });

  it("answers 404 TOOL_UNKNOWN for a tool it does not sell", async () => {
    const tools = await startTools();
    const response = await tools.call("{}", {}, "/v1/tools/no-such-tool");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "TOOL_UNKNOWN" });
  });

  it("returns the same challenge for the same Idempotency-Key", async () => {
    const tools = await startTools();
    const headers = { "idempotency-key": "tool-call-1" };
    const first = await tools.call('{"text":"hi"}', headers);
    const second = await tools.call('{"text":"hi"}', headers);
    expect(second.headers.get("www-authenticate")).toBe(first.headers.get("www-authenticate"));
    expect(tools.preimages.size).toBe(1);
  });

  it("refuses a paid chat token on a tool, and a tool token on chat", async () => {
    const tools = await startTools();
    const chat = await fetch(`${tools.base}/v1/chat`, {
      method: "POST",
      body: JSON.stringify({ model: "test-model", prompt: "hello" }),
    });
    const match = /token="([0-9a-f]+)", invoice="([^"]+)"/.exec(
      chat.headers.get("www-authenticate") ?? "",
    );
    if (match?.[1] === undefined || match[2] === undefined) throw new Error("no chat challenge");
    const chatAuthorization = `F402 ${match[1]}:${tools.pay(match[2])}`;
    const onTool = await tools.call('{"text":"hi"}', { authorization: chatAuthorization });
    expect(await onTool.json()).toEqual({ error: "TOKEN_MODEL_MISMATCH" });

    const { token, invoice } = await tools.challenge();
    const toolAuthorization = `F402 ${token}:${tools.pay(invoice)}`;
    const onChat = await fetch(`${tools.base}/v1/chat`, {
      method: "POST",
      headers: { authorization: toolAuthorization },
      body: JSON.stringify({ model: "echo-tool", prompt: "hello" }),
    });
    expect(onChat.status).toBe(401);
    expect(tools.runs.count).toBe(0);
  });

  it("logs the tool and payment hash, never the input, token or preimage", async () => {
    const tools = await startTools();
    const { token, invoice } = await tools.challenge('{"text":"secret input"}');
    const preimage = tools.pay(invoice);
    await tools.call('{"text":"secret input"}', { authorization: `F402 ${token}:${preimage}` });
    const log = tools.lines.join("\n");
    expect(log).toMatch(/tool call served/);
    expect(log).not.toMatch(/secret input/);
    expect(log).not.toContain(token);
    expect(log).not.toContain(preimage);
  });
});

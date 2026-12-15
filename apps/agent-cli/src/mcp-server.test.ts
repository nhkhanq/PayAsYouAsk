import { PassThrough } from "node:stream";
import { formatF402Challenge, mintF402Token } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createMcpHandler, formatCkb, serveStdio } from "#src/mcp-server.ts";
import type { Payer, PayOutcome } from "#src/pay-per-use.ts";
import { listTools, payPerTool } from "#src/pay-per-tool.ts";

const HASH_HEX = `0x${"07".repeat(32)}`;
const TOKEN = mintF402Token({
  tokenId: new Uint8Array(16).fill(1),
  f402RootKey: new Uint8Array(32).fill(9),
  paymentHash: new Uint8Array(32).fill(7),
  model: "fetch-page",
  outputCapTokens: 0,
  priceShannons: 10_000_000n,
  expiresAtMs: Date.UTC(2030, 0, 1),
});
const PAID: PayOutcome = { paid: { preimageHex: `0x${"ab".repeat(32)}`, feeShannons: 900_000n } };

const LISTING = {
  simulated: false,
  tools: [
    {
      name: "fetch-page",
      description: "Fetch a page.",
      inputSchema: { type: "object", properties: { url: { type: "string" } } },
      priceUsdMicros: "1000",
      priceShannons: "10000000",
      totalShannons: "11000000",
    },
    {
      name: "Bad Name",
      description: "x",
      inputSchema: {},
      priceUsdMicros: "1",
      priceShannons: "1",
      totalShannons: "1",
    },
  ],
};

type Call = {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
};

function service(
  served: () => Response = () => Response.json({ tool: "fetch-page", output: { text: "hi" } }),
) {
  const calls: Call[] = [];
  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    const authorization = new Headers(init.headers).get("authorization");
    calls.push({ url, method: init.method ?? "GET", authorization });
    if (url.endsWith("/v1/tools")) return Promise.resolve(Response.json(LISTING));
    if (authorization === null) {
      return Promise.resolve(
        new Response(JSON.stringify({ priceShannons: "10000000", feeShannons: "1000000" }), {
          status: 402,
          headers: { "www-authenticate": formatF402Challenge({ token: TOKEN, invoice: "fibt1x" }) },
        }),
      );
    }
    return Promise.resolve(served());
  };
  return { calls, fetch };
}

function payer(outcomes: PayOutcome[]) {
  const paid: string[] = [];
  const checked: string[] = [];
  const next = (): PayOutcome => outcomes.shift() ?? PAID;
  const port: Payer = {
    invoiceAmount: () => Promise.resolve(10_000_000n),
    pay: (_invoice, hash) => {
      paid.push(hash);
      return Promise.resolve(next());
    },
    check: (hash) => {
      checked.push(hash);
      return Promise.resolve(next());
    },
  };
  return { port, paid, checked };
}

function mcp(
  options: {
    readonly svc?: ReturnType<typeof service>;
    readonly node?: ReturnType<typeof payer>;
    readonly budgetCkb?: bigint;
  } = {},
) {
  const svc = options.svc ?? service();
  const node = options.node ?? payer([]);
  let key = 0;
  const handle = createMcpHandler({
    serviceUrl: "https://svc.example/",
    fetch: svc.fetch,
    payer: node.port,
    maxCallShannons: 100_000_000n,
    budgetShannons: (options.budgetCkb ?? 20n) * 100_000_000n,
    newKey: () => `key-${String((key += 1))}`,
    log: () => undefined,
  });
  let id = 0;
  const request = async (method: string, params: unknown = {}) => {
    id += 1;
    return (await handle({ jsonrpc: "2.0", id, method, params })) as Record<string, unknown> & {
      result?: Record<string, unknown>;
    };
  };
  const callTool = async (name: string, args: unknown) => {
    const response = await request("tools/call", { name, arguments: args });
    return response.result as { content: { text: string }[]; isError: boolean };
  };
  return { handle, request, callTool, svc, node };
}

describe("listTools and payPerTool", () => {
  it("lists only well-formed tools, with prices as amounts", async () => {
    const listed = await listTools("https://svc.example/", service().fetch);
    expect(listed).toEqual({
      ok: [
        {
          name: "fetch-page",
          description: "Fetch a page.",
          inputSchema: { type: "object", properties: { url: { type: "string" } } },
          priceUsdMicros: 1000n,
          priceShannons: 10_000_000n,
          totalShannons: 11_000_000n,
        },
      ],
    });
  });

  it("pays a call once and returns its output and receipt", async () => {
    const svc = service();
    const node = payer([]);
    const result = await payPerTool(
      {
        serviceUrl: "https://svc.example",
        tool: "fetch-page",
        input: { url: "https://a.example/" },
        maxTotalShannons: 20_000_000n,
        idempotencyKey: "k",
      },
      node.port,
      svc.fetch,
    );
    expect(result).toEqual({
      ok: {
        served: { output: { text: "hi" } },
        receipt: { priceShannons: 10_000_000n, feeShannons: 900_000n, paymentHash: HASH_HEX },
      },
    });
    expect(node.paid).toEqual([HASH_HEX]);
    expect(svc.calls.map((call) => call.url)).toEqual([
      "https://svc.example/v1/tools/fetch-page",
      "https://svc.example/v1/tools/fetch-page",
    ]);
  });

  it("refuses a name that is not a tool name before any request", async () => {
    const svc = service();
    const result = await payPerTool(
      {
        serviceUrl: "https://svc.example",
        tool: "../chat",
        input: {},
        maxTotalShannons: 1n,
        idempotencyKey: "k",
      },
      payer([]).port,
      svc.fetch,
    );
    expect(result).toMatchObject({ refused: "TOOL_UNKNOWN" });
    expect(svc.calls).toEqual([]);
  });
});

describe("createMcpHandler", () => {
  it("initializes in the client's protocol version, or the newest it knows", async () => {
    const { request } = mcp();
    const known = await request("initialize", { protocolVersion: "2025-03-26" });
    expect(known.result).toMatchObject({
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "payasyouask-tools" },
    });
    const unknown = await request("initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.result).toMatchObject({ protocolVersion: "2025-06-18" });
  });

  it("answers no notification, and an unknown method with -32601", async () => {
    const { handle, request } = mcp();
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeUndefined();
    expect((await request("resources/list")).error).toMatchObject({ code: -32601 });
    expect((await request("ping")).result).toEqual({});
  });

  it("lists the service's tools with their price, and the free budget tool", async () => {
    const { request } = mcp();
    const { result } = await request("tools/list");
    const tools = (result?.tools ?? []) as { name: string; description: string }[];
    expect(tools.map((tool) => tool.name)).toEqual(["fetch-page", "session-budget"]);
    expect(tools[0]?.description).toMatch(/Costs about 0\.11 CKB a call/);
  });

  it("pays a call, returns the output, and counts it against the budget", async () => {
    const { callTool } = mcp();
    const result = await callTool("fetch-page", { url: "https://a.example/" });
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content[0]?.text ?? "")).toEqual({ text: "hi" });
    expect(result.content[1]?.text).toMatch(/Paid 0\.1 CKB \+ 0\.009 CKB routing fee/);
    const budget = await callTool("session-budget", {});
    expect(budget.content[0]?.text).toMatch(/Spent this session: 0\.109 CKB of 20 CKB/);
  });

  it("resumes an unconfirmed payment on the same call and never pays twice", async () => {
    const node = payer([{ unknown: true }]);
    const { callTool } = mcp({ node });
    const first = await callTool("fetch-page", { url: "https://a.example/" });
    expect(first.isError).toBe(true);
    expect(first.content[0]?.text).toMatch(/can't confirm the payment yet/);
    const second = await callTool("fetch-page", { url: "https://a.example/" });
    expect(second.isError).toBe(false);
    expect(node.paid).toEqual([HASH_HEX]);
    expect(node.checked).toEqual([HASH_HEX]);
    expect(second.content[1]?.text).toMatch(/Paid earlier/);
    // Counted at the per-call maximum while in doubt: the budget is never passed.
    const budget = await callTool("session-budget", {});
    expect(budget.content[0]?.text).toMatch(/Spent this session: 1 CKB/);
  });

  it("gives the reserved budget back when a payment in doubt turns out failed", async () => {
    const node = payer([{ unknown: true }, { failed: "No route" }]);
    const { callTool } = mcp({ node });
    await callTool("fetch-page", { url: "https://a.example/" });
    const failed = await callTool("fetch-page", { url: "https://a.example/" });
    expect(failed.content[0]?.text).toMatch(/^PAYMENT_FAILED/);
    const budget = await callTool("session-budget", {});
    expect(budget.content[0]?.text).toMatch(/Spent this session: 0 CKB/);
  });

  it("pays nothing once the session budget is used", async () => {
    const node = payer([]);
    const { callTool } = mcp({ node, budgetCkb: 0n });
    const refused = await callTool("fetch-page", { url: "https://a.example/" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toMatch(/^BUDGET_USED/);
    expect(node.paid).toEqual([]);
  });

  it("reports a refusal from the service as an error result, nothing paid", async () => {
    const svc = service();
    const refusing = (url: string, init: RequestInit): Promise<Response> =>
      url.endsWith("/fetch-page") && new Headers(init.headers).get("authorization") === null
        ? Promise.resolve(
            Response.json({ error: "URL_NOT_ALLOWED", message: "Not charged." }, { status: 400 }),
          )
        : svc.fetch(url, init);
    const node = payer([]);
    const { callTool } = mcp({ svc: { calls: svc.calls, fetch: refusing }, node });
    const result = await callTool("fetch-page", { url: "http://10.0.0.1/" });
    expect(result).toEqual({
      content: [{ type: "text", text: "URL_NOT_ALLOWED: Not charged." }],
      isError: true,
    });
    expect(node.paid).toEqual([]);
  });
});

describe("serveStdio", () => {
  it("answers one line per request, a parse error with no id, and nothing for a notification", async () => {
    const { handle } = mcp();
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
    const done = serveStdio(handle, input, output);
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.write("{broken\n");
    input.end('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    await done;
    const lines = chunks
      .join("")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as unknown);
    expect(lines).toContainEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect(lines).toContainEqual({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
    expect(lines).toHaveLength(2);
  });
});

describe("formatCkb", () => {
  it("shows CKB without trailing zeros", () => {
    expect(formatCkb(0n)).toBe("0");
    expect(formatCkb(100_000_000n)).toBe("1");
    expect(formatCkb(10_900_000n)).toBe("0.109");
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  GET_INVOICE_NOT_FOUND,
  NODE_INFO,
  stubFetch,
  UNAUTHORIZED,
} from "#test/fixtures/fnn-0-10-1.ts";
import { FiberRpcError, isOutcomeUnknown } from "#src/rpc-error.ts";
import { createFiberRpcTransport, type FiberRpcLogEntry } from "#src/rpc-transport.ts";

const URL_LOCAL = "http://127.0.0.1:8227";
const passThrough = (value: unknown): unknown => value;
const AUTH_TOKEN = "EoQBChoKBW5vZGUxGAMiDwoNCAESCQoHbm9kZS1pZBIk+/=";

async function rejection(promise: Promise<unknown>): Promise<FiberRpcError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FiberRpcError) return error;
    throw error;
  }
  throw new Error("expected a FiberRpcError");
}

function replyingWith(body: string, status = 200): typeof fetch {
  return () => Promise.resolve(new Response(body, { status }));
}

describe("createFiberRpcTransport: request", () => {
  it("posts a JSON-RPC 2.0 envelope with the params object in a one-element array", async () => {
    const stub = stubFetch(NODE_INFO.reply);
    const transport = createFiberRpcTransport({ url: URL_LOCAL, fetch: stub.fetch });

    await transport.call({ method: "node_info", params: {}, read: passThrough });

    const [request] = stub.requests;
    expect(request?.url).toBe(`${URL_LOCAL}/`);
    expect(request?.headers.get("content-type")).toBe("application/json");
    expect(request?.body).toEqual({ jsonrpc: "2.0", id: 1, method: "node_info", params: [{}] });
  });

  it("numbers each request with a new id", async () => {
    const stub = stubFetch(NODE_INFO.reply, NODE_INFO.reply);
    const transport = createFiberRpcTransport({ url: URL_LOCAL, fetch: stub.fetch });

    await transport.call({ method: "node_info", params: {}, read: passThrough });
    await transport.call({ method: "node_info", params: {}, read: passThrough });

    expect(stub.requests.map((request) => request.body.id)).toEqual([1, 2]);
  });

  it("sends the auth token as a bearer header, and no header without one", async () => {
    const withToken = stubFetch(NODE_INFO.reply);
    const without = stubFetch(NODE_INFO.reply);

    await createFiberRpcTransport({
      url: URL_LOCAL,
      authToken: AUTH_TOKEN,
      fetch: withToken.fetch,
    }).call({ method: "node_info", params: {}, read: passThrough });
    await createFiberRpcTransport({ url: URL_LOCAL, fetch: without.fetch }).call({
      method: "node_info",
      params: {},
      read: passThrough,
    });

    expect(withToken.requests[0]?.headers.get("authorization")).toBe(`Bearer ${AUTH_TOKEN}`);
    expect(without.requests[0]?.headers.has("authorization")).toBe(false);
  });
});

describe("createFiberRpcTransport: endpoint", () => {
  it("refuses an auth token over plain http to a host that is not loopback", () => {
    expect(() =>
      createFiberRpcTransport({ url: "http://10.0.0.5:8227", authToken: AUTH_TOKEN }),
    ).toThrow(expect.objectContaining({ code: "RPC_INSECURE_TRANSPORT" }));
  });

  it.each([
    ["https://node.example:8227"],
    ["http://127.0.0.1:8227"],
    ["http://localhost:8227"],
    ["http://[::1]:8227"],
  ])("accepts an auth token for %s", (url) => {
    expect(() => createFiberRpcTransport({ url, authToken: AUTH_TOKEN })).not.toThrow();
  });

  it("accepts plain http to any host without a token", () => {
    expect(() => createFiberRpcTransport({ url: "http://10.0.0.5:8227" })).not.toThrow();
  });

  it("refuses a URL that is not absolute http or https", () => {
    expect(() => createFiberRpcTransport({ url: "node:8227/x" })).toThrow(
      expect.objectContaining({ code: "RPC_INVALID_PARAMS" }),
    );
    expect(() => createFiberRpcTransport({ url: "not a url" })).toThrow(
      expect.objectContaining({ code: "RPC_INVALID_PARAMS" }),
    );
  });
});

describe("createFiberRpcTransport: replies", () => {
  it("returns the result of a success reply", async () => {
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      fetch: stubFetch(NODE_INFO.reply).fetch,
    });

    await expect(
      transport.call({ method: "node_info", params: {}, read: passThrough }),
    ).resolves.toEqual(NODE_INFO.reply.result);
  });

  it("throws RPC_ERROR with the node's code and message for an error reply", async () => {
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      fetch: stubFetch(GET_INVOICE_NOT_FOUND.reply).fetch,
    });

    const error = await rejection(
      transport.call({ method: "get_invoice", params: {}, read: passThrough }),
    );

    expect(error.code).toBe("RPC_ERROR");
    expect(error.rpcCode).toBe(-32000);
    expect(error.message).toContain("invoice not found");
  });

  it("throws RPC_UNAUTHORIZED for -32999", async () => {
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      fetch: stubFetch(UNAUTHORIZED.reply).fetch,
    });

    const error = await rejection(
      transport.call({ method: "node_info", params: {}, read: passThrough }),
    );

    expect(error.code).toBe("RPC_UNAUTHORIZED");
    expect(error.rpcCode).toBe(-32999);
  });

  it.each([
    ["HTTP 500", replyingWith("oops", 500), "RPC_HTTP_STATUS"],
    ["a body that is not JSON", replyingWith("<html>"), "RPC_INVALID_RESPONSE"],
    [
      "a reply to another id",
      replyingWith(JSON.stringify({ jsonrpc: "2.0", id: 99, result: {} })),
      "RPC_INVALID_RESPONSE",
    ],
    [
      "both result and error",
      replyingWith(
        JSON.stringify({ jsonrpc: "2.0", id: 1, result: {}, error: { code: 1, message: "x" } }),
      ),
      "RPC_INVALID_RESPONSE",
    ],
    [
      "neither result nor error",
      replyingWith(JSON.stringify({ jsonrpc: "2.0", id: 1 })),
      "RPC_INVALID_RESPONSE",
    ],
    [
      "a malformed error",
      replyingWith(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: "x" } })),
      "RPC_INVALID_RESPONSE",
    ],
  ] as const)("throws for %s", async (_name, fetchStub, code) => {
    const transport = createFiberRpcTransport({ url: URL_LOCAL, fetch: fetchStub });

    expect(
      (await rejection(transport.call({ method: "node_info", params: {}, read: passThrough })))
        .code,
    ).toBe(code);
  });

  it("throws RPC_NETWORK with the cause when the node cannot be reached", async () => {
    const cause = new TypeError("fetch failed");
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      fetch: () => Promise.reject(cause),
    });

    const error = await rejection(
      transport.call({ method: "node_info", params: {}, read: passThrough }),
    );

    expect(error.code).toBe("RPC_NETWORK");
    expect(error.cause).toBe(cause);
  });

  it("throws RPC_TIMEOUT, an unknown outcome and not a failure, after timeoutMs", async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(init.signal?.reason as Error);
        });
      });
    const transport = createFiberRpcTransport({ url: URL_LOCAL, timeoutMs: 5, fetch: hanging });

    const error = await rejection(
      transport.call({ method: "new_invoice", params: {}, read: passThrough }),
    );

    expect(error.code).toBe("RPC_TIMEOUT");
    expect(error.message).toContain("unknown");
    expect(error.message).not.toMatch(/fail/i);
  });
});

describe("createFiberRpcTransport: unknown outcomes", () => {
  const bodyReadFails: typeof fetch = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      text: () => Promise.reject(new TypeError("terminated")),
    } as unknown as Response);

  it.each([
    ["a reply body that cannot be read", bodyReadFails, "RPC_NETWORK"],
    ["HTTP 504 from a proxy", replyingWith("gateway timeout", 504), "RPC_HTTP_STATUS"],
  ] as const)("reports %s as unknown, never as a failure", async (_name, fetchStub, code) => {
    const transport = createFiberRpcTransport({ url: URL_LOCAL, fetch: fetchStub });

    const error = await rejection(
      transport.call({ method: "new_invoice", params: {}, read: passThrough }),
    );

    expect(error.code).toBe(code);
    expect(isOutcomeUnknown(error)).toBe(true);
    expect(error.message).toContain("unknown");
    expect(error.message).not.toMatch(/fail|could not/i);
  });

  it.each([[Number.NaN], [-1], [Number.POSITIVE_INFINITY], [1.5]])(
    "refuses the timeoutMs %s at construction",
    (timeoutMs) => {
      expect(() => createFiberRpcTransport({ url: URL_LOCAL, timeoutMs })).toThrow(
        expect.objectContaining({ code: "RPC_INVALID_PARAMS" }),
      );
    },
  );

  it("never follows a redirect, which would resend a body holding a preimage", async () => {
    const seen: unknown[] = [];
    const recording: typeof fetch = (_input, init) => {
      seen.push(init?.redirect);
      return Promise.resolve(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null })));
    };
    const transport = createFiberRpcTransport({ url: URL_LOCAL, fetch: recording });

    await transport.call({ method: "settle_invoice", params: {}, read: passThrough });

    expect(seen).toEqual(["error"]);
  });
});

describe("createFiberRpcTransport: secrets", () => {
  const preimage = `0x${"7e".repeat(32)}`;
  const echoing = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    error: {
      code: -32602,
      message: `Invalid params ${preimage} ${preimage.slice(2).toUpperCase()} ${AUTH_TOKEN}`,
      data: `failed to decode ${preimage}`,
    },
  });

  it("keeps the token, the call's secrets and the node's data out of logs and errors", async () => {
    const entries: FiberRpcLogEntry[] = [];
    const consoleSpies = (["log", "info", "warn", "error", "debug", "trace"] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      authToken: AUTH_TOKEN,
      fetch: replyingWith(echoing),
      logger: (entry) => entries.push(entry),
    });

    const error = await rejection(
      transport.call({
        method: "settle_invoice",
        params: {},
        read: passThrough,
        secrets: [preimage],
      }),
    );

    const written = [error.message, JSON.stringify(entries)].join("\n").toLowerCase();
    expect(written).not.toContain(preimage.slice(2));
    expect(written).not.toContain(AUTH_TOKEN.toLowerCase());
    expect(written).not.toContain("failed to decode");
    expect(entries).toEqual([
      expect.objectContaining({ method: "settle_invoice", outcome: "error", rpcCode: -32602 }),
    ]);
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });

  it("logs a success with its method, id and duration only", async () => {
    const entries: FiberRpcLogEntry[] = [];
    const transport = createFiberRpcTransport({
      url: URL_LOCAL,
      fetch: stubFetch(NODE_INFO.reply).fetch,
      logger: (entry) => entries.push(entry),
    });

    await transport.call({ method: "node_info", params: {}, read: passThrough });

    expect(entries).toHaveLength(1);
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual(["durationMs", "id", "method", "outcome"]);
  });
});

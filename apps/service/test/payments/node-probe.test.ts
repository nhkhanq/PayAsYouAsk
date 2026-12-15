import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createNodeInfoProbe } from "#src/payments/node-probe.ts";

const TEST_RPC_TOKEN = "test-rpc-token";

type Received = {
  readonly method: string;
  readonly authorization: string | undefined;
  body: string;
};

const servers: Server[] = [];

async function startFakeNode(
  handle: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ readonly url: string; readonly received: Received[]; readonly server: Server }> {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    const entry: Received = {
      method: request.method ?? "",
      authorization: request.headers.authorization,
      body: "",
    };
    received.push(entry);
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      entry.body += chunk;
    });
    request.on("end", () => {
      handle(request, response);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${String(port)}`, received, server };
}

async function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
}

function replyJson(body: unknown, status = 200) {
  return (_request: IncomingMessage, response: ServerResponse): void => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .filter((server) => server.listening)
      .map(stop),
  );
});

describe("createNodeInfoProbe", () => {
  it("reports reachable when the node answers node_info, sending the bearer token", async () => {
    const node = await startFakeNode(
      replyJson({ jsonrpc: "2.0", id: 1, result: { version: "0.10.1" } }),
    );
    const probe = createNodeInfoProbe({
      url: node.url,
      authToken: TEST_RPC_TOKEN,
      timeoutMs: 1000,
    });
    expect(await probe()).toBe("reachable");
    expect(node.received).toHaveLength(1);
    expect(node.received[0]?.method).toBe("POST");
    expect(node.received[0]?.authorization).toBe(`Bearer ${TEST_RPC_TOKEN}`);
    expect(JSON.parse(node.received[0]?.body ?? "")).toMatchObject({
      jsonrpc: "2.0",
      method: "node_info",
    });
  });

  it("sends no authorization header without a token", async () => {
    const node = await startFakeNode(replyJson({ jsonrpc: "2.0", id: 1, result: {} }));
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 1000 });
    expect(await probe()).toBe("reachable");
    expect(node.received[0]?.authorization).toBeUndefined();
  });

  it("reports reachable when the node answers with a JSON-RPC error", async () => {
    const node = await startFakeNode(
      replyJson({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "Invalid params" } }),
    );
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 1000 });
    expect(await probe()).toBe("reachable");
  });

  it("reports unreachable when the node refuses the request with 401", async () => {
    const node = await startFakeNode(replyJson({ error: "unauthorized" }, 401));
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 1000 });
    expect(await probe()).toBe("unreachable");
  });

  it("reports unreachable when the reply is not JSON-RPC", async () => {
    const node = await startFakeNode((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<html>not a node</html>");
    });
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 1000 });
    expect(await probe()).toBe("unreachable");
  });

  it("reports unreachable when the node is stopped", async () => {
    const node = await startFakeNode(replyJson({ jsonrpc: "2.0", id: 1, result: {} }));
    await stop(node.server);
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 1000 });
    expect(await probe()).toBe("unreachable");
  });

  it("reports unknown, not unreachable, when the node does not answer in time", async () => {
    const node = await startFakeNode(() => undefined);
    const probe = createNodeInfoProbe({ url: node.url, timeoutMs: 50 });
    const reachability = await probe();
    expect(reachability).toBe("unknown");
    expect(reachability).not.toBe("reachable");
    expect(reachability).not.toBe("unreachable");
  });
});

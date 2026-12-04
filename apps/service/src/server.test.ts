import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { loadServiceConfig } from "#src/config.ts";
import { createLogger, type Logger } from "#src/logger.ts";
import { createNodeInfoProbe, type NodeProbe } from "#src/node-probe.ts";
import { createServiceServer } from "#src/server.ts";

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

async function startService(
  probeNode: NodeProbe,
  logger: Logger,
  healthProbeTimeoutMs?: number,
): Promise<string> {
  return listen(
    createServiceServer({
      logger,
      probeNode,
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

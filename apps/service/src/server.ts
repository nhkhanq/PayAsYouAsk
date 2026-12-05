import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Logger } from "#src/logger.ts";
import type { NodeProbe, NodeReachability } from "#src/node-probe.ts";

export type ServiceServerOptions = {
  readonly logger: Logger;
  readonly probeNode: NodeProbe;
  readonly healthProbeTimeoutMs?: number;
};

const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3000;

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

export function createServiceServer(options: ServiceServerOptions): Server {
  const healthProbeTimeoutMs = options.healthProbeTimeoutMs ?? DEFAULT_HEALTH_PROBE_TIMEOUT_MS;

  const route = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = (request.url ?? "/").split("?")[0];
    if (request.method === "GET" && path === "/health") {
      const node = await probeWithin(options.probeNode, healthProbeTimeoutMs);
      sendJson(response, node === "reachable" ? 200 : 503, { service: "ok", node });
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
    route(request, response).catch((error: unknown) => {
      logger.error("request failed", { error });
      if (!response.headersSent) sendJson(response, 500, { error: "internal error" });
      else response.destroy();
    });
  });
}

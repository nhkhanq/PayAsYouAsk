import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dashboardRoutes } from "#src/http/dashboard-routes.ts";
import { redeemRoutes } from "#src/http/redeem-routes.ts";
import { error, type Reply } from "#src/http/replies.ts";
import type { ResellerServerOptions } from "#src/http/server-options.ts";
import { voucherRoutes } from "#src/http/voucher-routes.ts";

// The app calls these from its own origin; nothing else is open to another site.
const PUBLIC_PATHS = new Set([
  "/health",
  "/v1/redeem",
  "/v1/redeem-credit",
  "/v1/gifts",
  "/v1/gifts/status",
]);

export function createResellerServer(options: ResellerServerOptions): Server {
  const { logger } = options;
  const routes = [dashboardRoutes(options), redeemRoutes(options), voucherRoutes(options)];

  const route = async (request: IncomingMessage, path: string): Promise<Reply> => {
    if (path === "/health") {
      if (request.method !== "GET") return error(405, "METHOD_NOT_ALLOWED");
      return {
        status: 200,
        body: { status: "ok", network: "testnet", rateSimulated: options.isRateSimulated },
      };
    }
    for (const answer of routes) {
      const reply = await answer(request, path);
      if (reply !== undefined) return reply;
    }
    return error(404, "NOT_FOUND");
  };

  const corsHeaders = (request: IncomingMessage, path: string): Record<string, string> => {
    const origin = request.headers.origin;
    if (
      options.appOrigin === undefined ||
      origin !== options.appOrigin ||
      !PUBLIC_PATHS.has(path)
    ) {
      return {};
    }
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "content-type",
      "access-control-expose-headers": "retry-after, x-request-id",
      vary: "origin",
    };
  };

  const respond = (response: ServerResponse, reply: Reply, headers: Record<string, string>) => {
    response.writeHead(reply.status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
      ...reply.headers,
    });
    response.end(reply.html ?? JSON.stringify(reply.body));
  };

  return createServer((request, response) => {
    const requestId = randomUUID();
    const log = logger.child({ requestId });
    // Node's parser lets through targets such as `//[`, which no URL can hold.
    const path = URL.parse(request.url ?? "/", "http://localhost")?.pathname;
    if (path === undefined) {
      log.info("request", { method: request.method, status: 400 });
      respond(response, error(400, "PATH_INVALID"), { "x-request-id": requestId });
      return;
    }
    const headers = { "x-request-id": requestId, ...corsHeaders(request, path) };
    if (request.method === "OPTIONS") {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    route(request, path)
      .catch((cause: unknown) => {
        // Converted to an outcome: logged for the operator, the client sees only a code.
        log.error("request failed", { path, error: cause });
        return error(500, "INTERNAL_ERROR");
      })
      .then((reply) => {
        log.info("request", { method: request.method, path, status: reply.status });
        respond(response, reply, headers);
      })
      .catch((cause: unknown) => {
        // Recovered: the client went away while the reply was written.
        log.warn("reply not written", { path, error: cause });
      });
  });
}

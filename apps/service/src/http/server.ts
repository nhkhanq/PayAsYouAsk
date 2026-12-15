import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { Moderation } from "#src/chat/moderation.ts";
import { createClientOf } from "#src/http/client-of.ts";
import { sendJson } from "#src/http/replies.ts";
import type { Route, RouteContext, RouteDeps } from "#src/http/route.ts";
import { type ChatOptions, chatRoute } from "#src/http/routes/chat-routes.ts";
import { creditRoutes } from "#src/http/routes/credit-routes.ts";
import { creditImageRoute } from "#src/http/routes/credit-use.ts";
import { healthRoute } from "#src/http/routes/health-route.ts";
import { imageRoutes } from "#src/http/routes/image-routes.ts";
import { type OperatorOptions, operatorRoute } from "#src/http/routes/operator-route.ts";
import { channelRoutesRoute, quotesRoute } from "#src/http/routes/quote-routes.ts";
import { shareRoutes } from "#src/http/routes/share-routes.ts";
import { type SyncOptions, syncRoute } from "#src/http/routes/sync-route.ts";
import { toolRoutes, type ToolsOptions } from "#src/http/routes/tool-routes.ts";
import { createScreenPrompt } from "#src/http/screen-prompt.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { ImageJobs } from "#src/media/image-jobs.ts";
import type { ChannelRoutesResult } from "#src/payments/channel-routes.ts";
import type { NodeProbe } from "#src/payments/node-probe.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { ShareStore } from "#src/storage/share-store.ts";

export type ServiceServerOptions = ChatOptions & {
  readonly logger: Logger;
  readonly probeNode: NodeProbe;
  readonly images?: ImageJobs;
  /** Every model that can be quoted, for `GET /v1/quotes`. */
  readonly quotes?: QuoteBook;
  /** Without it, `/operator/spending` does not exist. */
  readonly operator?: OperatorOptions;
  /** Lowercase header a trusted proxy sets to the caller's address; unset, the TCP peer is it. */
  readonly clientAddressHeader?: string;
  readonly now?: () => number;
  readonly healthProbeTimeoutMs?: number;
  /** Without it, `GET /v1/routes` does not exist. */
  readonly channelRoutes?: () => Promise<ChannelRoutesResult>;
  /** Checks every chat and image prompt before anything is charged; without it, none is checked. */
  readonly moderation?: Moderation;
  /** Without it, the `/v1/shares` routes do not exist. */
  readonly shares?: ShareStore;
  /** Without it, `/v1/sync` does not exist. */
  readonly sync?: SyncOptions;
  /** Without it, the `/v1/tools` routes do not exist. */
  readonly tools?: ToolsOptions;
};

function routesOf(options: ServiceServerOptions): readonly Route[] {
  const { credit, images } = options;
  const deps: RouteDeps = {
    now: options.now ?? ((): number => Date.now()),
    clientOf: createClientOf(options.clientAddressHeader),
    screenPrompt: createScreenPrompt(options.moderation),
  };
  const routes: Route[] = [healthRoute(options.probeNode, options.healthProbeTimeoutMs)];
  if (options.quotes !== undefined) routes.push(quotesRoute(options.quotes));
  if (options.channelRoutes !== undefined) routes.push(channelRoutesRoute(options.channelRoutes));
  if (options.operator !== undefined) routes.push(operatorRoute(options.operator, deps.now));
  if (options.sync !== undefined) routes.push(syncRoute(options.sync));
  if (options.shares !== undefined) routes.push(shareRoutes(options.shares, deps));
  if (options.tools !== undefined) routes.push(toolRoutes(options.tools, deps));
  if (credit !== undefined) routes.push(creditRoutes(credit, deps));
  // Before imageRoutes: with a credit key, an image is paid from credit and needs no invoice.
  if (credit?.images !== undefined) routes.push(creditImageRoute(credit.images, deps));
  if (images !== undefined) routes.push(imageRoutes(images, deps));
  routes.push(chatRoute(options, deps));
  return routes;
}

async function dispatch(routes: readonly Route[], context: RouteContext): Promise<void> {
  const { response } = context;
  for (const route of routes) {
    const reply = await route(context);
    if (reply === undefined) continue;
    if ("sent" in reply) return;
    for (const [name, value] of Object.entries(reply.headers ?? {})) {
      response.setHeader(name, value);
    }
    sendJson(response, reply.status, reply.body);
    return;
  }
  sendJson(response, 404, { error: "not found" });
}

export function createServiceServer(options: ServiceServerOptions): Server {
  const routes = routesOf(options);
  return createServer((request, response) => {
    const startedAt = performance.now();
    // Generated here, never taken from the request: an incoming id is untrusted input.
    const requestId = randomUUID();
    const logger = options.logger.child({ requestId });
    response.setHeader("x-request-id", requestId);
    // Image bytes carry the generator's MIME type: a browser must not sniff them into HTML.
    response.setHeader("x-content-type-options", "nosniff");
    response.on("finish", () => {
      logger.info("request", {
        method: request.method,
        path: (request.url ?? "/").split("?")[0],
        status: response.statusCode,
        durationMs: Math.round(performance.now() - startedAt),
      });
    });
    const [path = "/", query = ""] = (request.url ?? "/").split("?");
    dispatch(routes, { request, response, logger, path, query }).catch((error: unknown) => {
      logger.error("request failed", { error });
      if (!response.headersSent) sendJson(response, 500, { error: "internal error" });
      else response.destroy();
    });
  });
}

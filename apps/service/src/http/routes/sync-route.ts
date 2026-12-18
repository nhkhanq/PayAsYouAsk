import type { IncomingMessage, ServerResponse } from "node:http";
import { syncIdOfToken } from "@payasyouask/core";
import { readBody } from "#src/http/read-request.ts";
import { sendJson, SERVED } from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import type { Logger } from "#src/logging/logger.ts";
import type { SyncStore } from "#src/storage/sync-store.ts";

export type SyncOptions = { readonly store: SyncStore; readonly maxBytes: number };

const SYNC_AUTH_PATTERN = /^Sync ([A-Za-z0-9_-]{43})$/;
const SYNC_VERSION_PATTERN = /^\d{1,9}$/;
const SYNC_REFUSAL_STATUS = {
  SYNC_VERSION_CONFLICT: 409,
  SYNC_RATE_LIMITED: 429,
  SYNC_FULL: 507,
} as const;

// A sealed snapshot is opaque bytes: the service checks the token's form, the size and the version.
async function answerSync(
  sync: SyncOptions,
  request: IncomingMessage,
  response: ServerResponse,
  logger: Logger,
  client: string | undefined,
): Promise<void> {
  const token = SYNC_AUTH_PATTERN.exec(request.headers.authorization ?? "")?.[1];
  const id = token === undefined ? undefined : syncIdOfToken(token);
  if (id === undefined) {
    sendJson(response, 401, { error: "SYNC_TOKEN_INVALID" });
    return;
  }
  if (request.method === "GET") {
    const record = sync.store.get(id);
    response.writeHead(record === undefined ? 204 : 200, {
      "content-type": "application/octet-stream",
      "cache-control": "no-store",
      "x-sync-version": String(record?.version ?? 0),
    });
    response.end(record === undefined ? undefined : Buffer.from(record.bytes));
    return;
  }
  const base = request.headers["x-sync-base-version"];
  if (typeof base !== "string" || !SYNC_VERSION_PATTERN.test(base)) {
    sendJson(response, 400, { error: "SYNC_VERSION_INVALID" });
    return;
  }
  const body = await readBody(request, sync.maxBytes);
  if (body === undefined) {
    sendJson(response, 413, { error: "SYNC_TOO_LARGE" });
    return;
  }
  if (body.length === 0) {
    sendJson(response, 400, { error: "SYNC_EMPTY" });
    return;
  }
  const result = sync.store.put(id, Number(base), new Uint8Array(body), Date.now(), client);
  if ("refuse" in result) {
    logger.info("sync refused", { code: result.refuse, record: id.slice(0, 8) });
    sendJson(response, SYNC_REFUSAL_STATUS[result.refuse], {
      error: result.refuse,
      ...("version" in result ? { version: result.version } : {}),
    });
    return;
  }
  logger.info("synced", { record: id.slice(0, 8), version: result.ok.version, bytes: body.length });
  sendJson(response, 200, { version: result.ok.version });
}

export function syncRoute(sync: SyncOptions, { clientOf }: Pick<RouteDeps, "clientOf">): Route {
  return async ({ request, response, logger, path }) => {
    if (path !== "/v1/sync" || (request.method !== "GET" && request.method !== "PUT")) {
      return undefined;
    }
    await answerSync(sync, request, response, logger, clientOf(request, logger));
    return SERVED;
  };
}

import type { IncomingMessage, ServerResponse } from "node:http";
import { PROMPT_MAX_BYTES } from "@payasyouask/core";
import { readBody } from "#src/http/read-request.ts";
import { bodyRefusal, type Reply, SERVED } from "#src/http/replies.ts";
import type { Route, RouteDeps } from "#src/http/route.ts";
import type { Logger } from "#src/logging/logger.ts";
import {
  SHARE_ID_PATTERN,
  type ShareRefusalCode,
  type ShareStore,
} from "#src/storage/share-store.ts";
import { textBetweenTags } from "#src/tools/page-text.ts";

// A page of up to 512 KiB, JSON-escaped.
export const SHARE_BODY_MAX_BYTES = 2 * 1024 * 1024;
export const SHARE_PATH_PATTERN = /^\/v1\/shares\/([^/]+)$/;
// The page is someone's own code: it runs with no origin, so it can read nothing of this site.
const SHARE_POLICY =
  "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";
export const SHARE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": SHARE_POLICY,
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
  "cache-control": "no-store",
} as const;

export const SHARE_REFUSAL_STATUS: Readonly<Record<ShareRefusalCode, number>> = {
  SHARE_TOO_LARGE: 413,
  SHARE_RATE_LIMITED: 429,
  SHARE_STORE_FULL: 503,
};

const CODE_TAGS: ReadonlySet<string> = new Set(["script", "style"]);

// Without markup, scripts or styles.
export function visibleTextOf(html: string): string {
  return textBetweenTags(html, CODE_TAGS).replace(/\s+/g, " ").trim().slice(0, PROMPT_MAX_BYTES);
}

// A fixed label, so nobody takes a shared page for this site's own.
const SHARE_LABEL =
  '<div data-shared-app-label="" style="all:initial;position:fixed;left:8px;bottom:8px;z-index:2147483647;' +
  "padding:4px 10px;border-radius:999px;background:rgba(17,17,16,.82);color:#fff;" +
  'font:12px/1.4 system-ui,sans-serif">A user-made app, shared for a few days. Not PayAsYouAsk itself.</div>';

export function withShareLabel(html: string): string {
  const end = html.toLowerCase().lastIndexOf("</body>");
  return end === -1
    ? `${html}${SHARE_LABEL}`
    : `${html.slice(0, end)}${SHARE_LABEL}${html.slice(end)}`;
}

function shareRefused(code: ShareRefusalCode, logger: Logger): Reply {
  logger.info("share refused", { code });
  return { status: SHARE_REFUSAL_STATUS[code], body: { error: code } };
}

export function shareRoutes(
  shares: ShareStore,
  { clientOf, screenPrompt }: Pick<RouteDeps, "clientOf" | "screenPrompt">,
): Route {
  const createShare = async (request: IncomingMessage, logger: Logger): Promise<Reply> => {
    const body = await readBody(request, SHARE_BODY_MAX_BYTES);
    if (body === undefined) return { status: 413, body: { error: "SHARE_TOO_LARGE" } };
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      return bodyRefusal("BODY_INVALID");
    }
    const html =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>).html
        : undefined;
    if (typeof html !== "string" || html.trim() === "") return bodyRefusal("BODY_INVALID");
    // Before any work on the page: a client over its limit costs nothing more.
    const client = clientOf(request, logger);
    const early = shares.refusalOf(html, client);
    if (early !== undefined) return shareRefused(early, logger);
    const text = visibleTextOf(html);
    const refused = text === "" ? undefined : await screenPrompt(text, logger);
    if (refused !== undefined) return refused;
    const result = shares.put(html, client);
    if ("refuse" in result) return shareRefused(result.refuse, logger);
    logger.info("app shared", { shareId: result.ok.id });
    return { status: 201, body: result.ok };
  };

  const serveShare = (response: ServerResponse, id: string): void => {
    const share = SHARE_ID_PATTERN.test(id) ? shares.get(id) : undefined;
    if (share === undefined) {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("This shared app has expired or never existed.");
      return;
    }
    response.writeHead(200, SHARE_HEADERS);
    response.end(withShareLabel(share.html));
  };

  return ({ request, response, logger, path }) => {
    if (request.method === "POST" && path === "/v1/shares") return createShare(request, logger);
    const id = request.method === "GET" ? SHARE_PATH_PATTERN.exec(path)?.[1] : undefined;
    if (id === undefined) return undefined;
    serveShare(response, id);
    return SERVED;
  };
}

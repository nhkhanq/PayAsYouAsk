import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { basename, extname, join, normalize, resolve, sep } from "node:path";
import { pipeline } from "node:stream";
import { clientKeyOf } from "../apps/service/src/http/client-address.ts";
import { parseRoute } from "../apps/web/src/shared/routes.ts";

const ISOLATION = { "Document-Isolation-Policy": "isolate-and-require-corp" };

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "connect-src 'self' https: wss:",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const PREVIEW_HEADERS = {
  "content-security-policy":
    "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads; frame-ancestors 'self'",
};

const SHARED_APP_PATH = /^\/service\/v1\/shares\/[A-Za-z0-9_-]+$/;
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

// A built file's name changes with its content. The last header outranks a shorter time set by a
// server in between, so the CDN keeps the file instead of fetching it again.
const BUILT_FILE_HEADERS = {
  "cache-control": "public, max-age=31536000, immutable",
  "cloudflare-cdn-cache-control": "public, max-age=31536000",
};

const MAX_TRACKED_CLIENTS = 10_000;
// Above the service's largest body, a 2 MiB snapshot.
const BODY_MAX_BYTES = 3 * 1024 * 1024;
const HEADERS_TIMEOUT_MS = 15_000;
// For receiving a request, not for answering it: an answer may stream for minutes.
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_CONNECTIONS = 2000;

function clientAddress(req) {
  return req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "";
}

// Fixed windows per client, an IPv6 client being its whole /64. Full, it forgets the oldest first.
export function createLimiter({ limit, windowMs }, now = Date.now) {
  const windows = new Map();
  return (address) => {
    const nowMs = now();
    const client = clientKeyOf(address);
    let window = windows.get(client);
    if (!window || nowMs - window.start >= windowMs) {
      windows.delete(client);
      if (windows.size >= MAX_TRACKED_CLIENTS) windows.delete(windows.keys().next().value);
      window = { start: nowMs, count: 0 };
      windows.set(client, window);
    }
    window.count += 1;
    return window.count > limit ? Math.ceil((window.start + windowMs - nowMs) / 1000) : 0;
  };
}

// The host is always the configured one: the request only ever adds to its path.
function upstreamOf(target, rest) {
  const base = new URL(target);
  const isSecure = base.protocol === "https:";
  return {
    client: isSecure ? https : http,
    options: {
      hostname: base.hostname.replace(/^\[|\]$/g, ""),
      port: base.port || (isSecure ? 443 : 80),
      path: base.pathname.replace(/\/+$/, "") + (rest.startsWith("/") ? rest : `/${rest}`),
    },
    host: base.host,
  };
}

/**
 * `proxies`: `[prefix, target, { limit, windowMs }]`, each passed on to its target.
 * `pages`: the limit of everything else.
 */
export function createWebServer({ dist: distDir, proxies, pages }) {
  const dist = resolve(distDir);
  const indexFile = join(dist, "index.html");
  const previewFile = join(dist, "preview.html");
  const routes = proxies.map(([prefix, target, limits]) => ({
    prefix,
    target,
    limiter: createLimiter(limits),
  }));
  const pageLimiter = createLimiter(pages);

  function proxy(req, res, { prefix, target }) {
    const rest = req.url.slice(prefix.length) || "/";
    const { client, options, host } = upstreamOf(target, rest);
    const headers = { ...req.headers, host, "x-forwarded-for": clientAddress(req) };
    const isSharedApp = req.method === "GET" && SHARED_APP_PATH.test(req.url.split("?")[0]);
    const upstream = client.request({ ...options, method: req.method, headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, {
        ...answer.headers,
        ...(isSharedApp ? {} : ISOLATION),
      });
      pipeline(answer, res, () => undefined);
    });
    upstream.on("error", () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, { "content-type": "text/plain", ...ISOLATION });
      res.end("upstream unreachable");
    });
    // A client that leaves stops the work done for it.
    res.on("close", () => {
      if (!res.writableFinished) upstream.destroy();
    });
    req.pipe(upstream);
  }

  // A path that is neither a screen nor a file gets the app too, as a 404: the app shows its own page for it.
  async function findFile(pathname) {
    if (parseRoute(pathname) !== "notFound") return { file: indexFile, status: 200 };
    try {
      const file = normalize(join(dist, decodeURIComponent(pathname)));
      if (file.startsWith(dist + sep) && (await stat(file)).isFile()) return { file, status: 200 };
    } catch {
      // No such file, or a broken escape in the path.
    }
    return { file: indexFile, status: 404 };
  }

  // The build leaves a .br file beside each large one.
  async function compressedOf(file, req) {
    if (!/\bbr\b/.test(String(req.headers["accept-encoding"] ?? ""))) return undefined;
    const compressed = `${file}.br`;
    return stat(compressed).then(
      () => compressed,
      () => undefined,
    );
  }

  async function serveFile(req, res) {
    const { file, status } = await findFile(new URL(req.url, "http://x").pathname);
    const isBuilt = file.startsWith(join(dist, "assets") + sep);
    const compressed = isBuilt ? await compressedOf(file, req) : undefined;
    const etag = `W/"${basename(file)}"`;
    const headers = {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      ...(isBuilt
        ? { ...BUILT_FILE_HEADERS, etag, vary: "accept-encoding" }
        : { "cache-control": "no-cache" }),
      ...(compressed === undefined ? {} : { "content-encoding": "br" }),
      "x-content-type-options": "nosniff",
      "content-security-policy": CSP,
      "referrer-policy": "no-referrer",
      "strict-transport-security": "max-age=31536000",
      ...(file === previewFile ? PREVIEW_HEADERS : ISOLATION),
    };
    if (isBuilt && String(req.headers["if-none-match"] ?? "").includes(`"${basename(file)}"`)) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const content = createReadStream(compressed ?? file);
    content.once("error", () => {
      if (!res.headersSent) res.writeHead(503, { "retry-after": "5", ...ISOLATION });
      res.end();
    });
    content.once("open", () => {
      res.writeHead(status, headers);
      pipeline(content, res, () => undefined);
    });
  }

  const refuse = (res, status, headers = {}) => {
    if (!res.headersSent) res.writeHead(status, { ...headers, ...ISOLATION });
    res.end();
  };

  async function answer(req, res) {
    const route = routes.find(
      ({ prefix }) => req.url === prefix || req.url.startsWith(`${prefix}/`),
    );
    const retryAfter = (route?.limiter ?? pageLimiter)(clientAddress(req));
    if (retryAfter) return refuse(res, 429, { "retry-after": String(retryAfter) });
    if (Number(req.headers["content-length"] ?? 0) > BODY_MAX_BYTES) {
      return refuse(res, 413, { connection: "close" });
    }
    if (route) return proxy(req, res, route);
    if (req.method !== "GET" && req.method !== "HEAD") return refuse(res, 405);
    return serveFile(req, res);
  }

  const server = http.createServer((req, res) => {
    // Nothing a client sends may end the process.
    answer(req, res).catch(() => refuse(res, 400));
  });
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.maxConnections = MAX_CONNECTIONS;
  return server;
}

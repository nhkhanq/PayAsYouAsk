import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { extname, join, normalize, resolve, sep } from "node:path";
import { parseRoute } from "../apps/web/src/shared/routes.ts";

const port = Number(process.env.WEB_PORT ?? 8095);
const host = process.env.WEB_HOST ?? "127.0.0.1";
const dist = resolve(process.env.WEB_DIST ?? "apps/web/dist");
const proxies = [
  ["/ckb", process.env.CKB_RPC_URL],
  ["/service", process.env.SERVICE_URL],
  ["/reseller", process.env.RESELLER_URL],
].filter(([, target]) => target);

const ckbLimit = Number(process.env.CKB_RATE_LIMIT ?? 300);
const ckbWindowMs = Number(process.env.CKB_RATE_WINDOW_SEC ?? 60) * 1000;
const appLimit = Number(process.env.APP_RATE_LIMIT ?? 600);
const appWindowMs = Number(process.env.APP_RATE_WINDOW_SEC ?? 60) * 1000;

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
const INDEX_FILE = join(dist, "index.html");
const PREVIEW_FILE = join(dist, "preview.html");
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

function clientAddress(req) {
  return req.headers["cf-connecting-ip"] ?? req.socket.remoteAddress ?? "";
}

// Fixed windows per client address; the map is cleared rather than grown without bound.
function createLimiter(limit, windowMs) {
  const windows = new Map();
  return (req) => {
    const now = Date.now();
    const address = clientAddress(req);
    let window = windows.get(address);
    if (!window || now - window.start >= windowMs) {
      if (windows.size > 10_000) windows.clear();
      window = { start: now, count: 0 };
      windows.set(address, window);
    }
    window.count += 1;
    return window.count > limit ? Math.ceil((window.start + windowMs - now) / 1000) : 0;
  };
}

const limiters = {
  "/ckb": createLimiter(ckbLimit, ckbWindowMs),
  "/service": createLimiter(appLimit, appWindowMs),
  "/reseller": createLimiter(appLimit, appWindowMs),
};

function proxy(req, res, prefix, target) {
  const base = new URL(target);
  const rest = req.url.slice(prefix.length) || "/";
  const url = new URL(base.pathname.replace(/\/+$/, "") + rest, base);
  const headers = { ...req.headers, host: url.host, "x-forwarded-for": clientAddress(req) };
  const client = url.protocol === "https:" ? https : http;
  const isSharedApp = req.method === "GET" && SHARED_APP_PATH.test(req.url.split("?")[0]);
  const upstream = client.request(url, { method: req.method, headers }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, {
      ...answer.headers,
      ...(isSharedApp ? {} : ISOLATION),
    });
    answer.pipe(res);
  });
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain", ...ISOLATION });
    res.end("upstream unreachable");
  });
  req.pipe(upstream);
}

// A path that is neither a screen nor a file gets the app too, as a 404: the app shows its own page for it.
async function findFile(pathname) {
  if (parseRoute(pathname) !== "notFound") return { file: INDEX_FILE, status: 200 };
  try {
    const file = normalize(join(dist, decodeURIComponent(pathname)));
    if (file.startsWith(dist + sep) && (await stat(file)).isFile()) return { file, status: 200 };
  } catch {
    // No such file, or a broken escape in the path.
  }
  return { file: INDEX_FILE, status: 404 };
}

async function serveFile(req, res) {
  const { file, status } = await findFile(new URL(req.url, "http://x").pathname);
  const immutable = file.includes(`${dist}/assets/`);
  res.writeHead(status, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
    "content-security-policy": CSP,
    "referrer-policy": "no-referrer",
    ...(file === PREVIEW_FILE ? PREVIEW_HEADERS : ISOLATION),
  });
  createReadStream(file).pipe(res);
}

http
  .createServer((req, res) => {
    const match = proxies.find(
      ([prefix]) => req.url === prefix || req.url.startsWith(`${prefix}/`),
    );
    if (match) {
      const retryAfter = limiters[match[0]](req);
      if (retryAfter) {
        res.writeHead(429, { "retry-after": String(retryAfter), ...ISOLATION });
        return res.end();
      }
    }
    if (match) return proxy(req, res, match[0], match[1]);
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, ISOLATION);
      return res.end();
    }
    serveFile(req, res).catch(() => {
      res.writeHead(500, ISOLATION);
      res.end();
    });
  })
  .listen(port, host, () => console.log(`web on http://${host}:${port}, serving ${dist}`));

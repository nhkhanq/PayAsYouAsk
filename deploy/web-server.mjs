import { createWebServer } from "./serve-web.mjs";

const port = Number(process.env.WEB_PORT ?? 8095);
const host = process.env.WEB_HOST ?? "127.0.0.1";
const dist = process.env.WEB_DIST ?? "apps/web/dist";
const windowOf = (name, limit) => ({
  limit: Number(process.env[`${name}_RATE_LIMIT`] ?? limit),
  windowMs: Number(process.env[`${name}_RATE_WINDOW_SEC`] ?? 60) * 1000,
});
const app = windowOf("APP", 600);

createWebServer({
  dist,
  proxies: [
    ["/ckb", process.env.CKB_RPC_URL, windowOf("CKB", 300)],
    ["/service", process.env.SERVICE_URL, app],
    ["/reseller", process.env.RESELLER_URL, app],
  ].filter(([, target]) => target),
  pages: windowOf("PAGE", 1200),
}).listen(port, host, () => console.log(`web on http://${host}:${port}, serving ${dist}`));

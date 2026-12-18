import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

type Limits = { readonly limit: number; readonly windowMs: number };
type ServeWeb = {
  readonly createWebServer: (options: {
    readonly dist: string;
    readonly proxies: readonly (readonly [string, string, Limits])[];
    readonly pages: Limits;
  }) => Server;
};
const SERVE_WEB = new URL("../../../../deploy/serve-web.mjs", import.meta.url).href;
const OPEN: Limits = { limit: 1_000_000, windowMs: 60_000 };

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function listen(server: Server): Promise<number> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  cleanups.push(() => {
    server.close();
    server.closeAllConnections();
  });
  return (server.address() as AddressInfo).port;
}

const echo = (name: string): Server =>
  http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.end(`${name} ${request.method ?? ""} ${request.url ?? ""}`);
    });
  });

type Answer = { status: number; text: string; headers: IncomingHttpHeaders };

async function start(limits: { proxy?: Limits; pages?: Limits } = {}) {
  const { createWebServer } = (await import(SERVE_WEB)) as ServeWeb;
  const dist = mkdtempSync(join(tmpdir(), "serve-web-"));
  cleanups.push(() => {
    rmSync(dist, { recursive: true, force: true });
  });
  mkdirSync(join(dist, "assets"));
  writeFileSync(join(dist, "index.html"), "<title>app</title>");
  writeFileSync(join(dist, "assets/app.js"), "1");
  writeFileSync(join(dist, "assets/app.js.br"), "compressed");
  const service = await listen(echo("service"));
  const internal = await listen(echo("internal"));
  const port = await listen(
    createWebServer({
      dist,
      proxies: [["/service", `http://127.0.0.1:${String(service)}/`, limits.proxy ?? OPEN]],
      pages: limits.pages ?? OPEN,
    }),
  );
  // Not `fetch`: it would tidy the path before sending it.
  const ask = (
    path: string,
    { method = "GET", headers = {} }: { method?: string; headers?: IncomingHttpHeaders } = {},
  ) =>
    new Promise<Answer>((done, fail) => {
      const request = http.request({ host: "127.0.0.1", port, path, method, headers }, (answer) => {
        let text = "";
        answer.on("data", (chunk: Buffer) => (text += chunk.toString()));
        answer.on("end", () => {
          done({ status: answer.statusCode ?? 0, text, headers: answer.headers });
        });
      });
      request.on("error", fail);
      request.end();
    });
  return { ask, internal };
}

describe("the public web server", () => {
  it("passes a request on to the configured service", async () => {
    const { ask } = await start();
    expect((await ask("/service/v1/quotes?model=a")).text).toBe("service GET /v1/quotes?model=a");
    expect((await ask("/service")).text).toBe("service GET /");
  });

  it.each(["//127.0.0.1:PORT/x", "/\\127.0.0.1:PORT/x", "//user@127.0.0.1:PORT/x"])(
    "never leaves the configured host for the path /service%s",
    async (path) => {
      const { ask, internal } = await start();
      const target = `/service${path.replace("PORT", String(internal))}`;
      expect((await ask(target)).text).toMatch(/^service GET /);
      expect((await ask(target, { method: "POST" })).text).toMatch(/^service POST /);
    },
  );

  it("survives paths that are no URL", async () => {
    const { ask } = await start();
    expect((await ask("//[")).status).toBe(400);
    expect((await ask("/service//[")).status).toBe(200);
    expect((await ask("/%zz")).status).toBe(404);
    expect((await ask("/chat")).status).toBe(200);
  });

  it("lets the CDN keep a built file, and sends its compressed copy to who reads it", async () => {
    const { ask } = await start();
    const plain = await ask("/assets/app.js");
    expect(plain.headers["content-encoding"]).toBeUndefined();
    expect(plain.headers["cloudflare-cdn-cache-control"]).toBe("public, max-age=31536000");
    const compressed = await ask("/assets/app.js", { headers: { "accept-encoding": "gzip, br" } });
    expect(compressed.text).toBe("compressed");
    expect(compressed.headers).toMatchObject({
      "content-encoding": "br",
      "content-type": "text/javascript; charset=utf-8",
    });
    const etag = String(compressed.headers.etag);
    const again = await ask("/assets/app.js", { headers: { "if-none-match": etag } });
    expect(again).toMatchObject({ status: 304, text: "" });
  });

  it("never lets the page itself be kept", async () => {
    const { ask } = await start();
    for (const path of ["/chat", "/assets/gone.js"]) {
      const { headers } = await ask(path);
      expect(headers["cache-control"]).toBe("no-cache");
      expect(headers["cloudflare-cdn-cache-control"]).toBeUndefined();
    }
  });

  it("serves files of the app only", async () => {
    const { ask } = await start();
    expect((await ask("/assets/app.js")).text).toBe("1");
    for (const path of ["/../package.json", "/%2e%2e/%2e%2e/etc/passwd", "/assets"]) {
      expect(await ask(path)).toMatchObject({ status: 404, text: "<title>app</title>" });
    }
  });

  it("limits each client, and takes one IPv6 /64 for one client", async () => {
    const { ask } = await start({ proxy: { limit: 2, windowMs: 60_000 } });
    const from = (address: string) =>
      ask("/service/x", { headers: { "cf-connecting-ip": address } });
    expect((await from("2001:db8:1:2::1")).status).toBe(200);
    expect((await from("2001:db8:1:2::2")).status).toBe(200);
    const limited = await from("2001:db8:1:2::3");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect((await from("2001:db8:1:3::1")).status).toBe(200);
  });

  it("limits page requests too, and refuses a body too large before passing it on", async () => {
    const { ask } = await start({ pages: { limit: 1, windowMs: 60_000 } });
    expect((await ask("/")).status).toBe(200);
    expect((await ask("/")).status).toBe(429);
    const tooLarge = { "content-length": String(4 * 1024 * 1024) };
    expect((await ask("/service/x", { method: "POST", headers: tooLarge })).status).toBe(413);
  });
});

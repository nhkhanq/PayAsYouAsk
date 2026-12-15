import http, { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  createPageFetcher,
  guardedLookup,
  isPublicAddress,
  parsePublicUrl,
  type ResolveAll,
} from "#src/tools/safe-fetch.ts";

const PUBLIC_V4 = "93.184.215.14";
const resolveTo =
  (...addresses: string[]): ResolveAll =>
  () =>
    Promise.resolve(
      addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })),
    );

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

async function startPages(
  handler: http.RequestListener,
): Promise<{ readonly port: number; readonly hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? "");
    handler(request, response);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, hits };
}

// Sends every request to the local test server, whatever its URL names, as a public host would be
// reached; the guarded lookup is tested on its own below.
function viaLocal(port: number): typeof http.request {
  const request = (
    url: URL,
    options: http.RequestOptions,
    callback: (response: http.IncomingMessage) => void,
  ): http.ClientRequest => {
    const headers = (options.headers ?? {}) as http.OutgoingHttpHeaders;
    return http.request(
      {
        method: options.method ?? "GET",
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        agent: false,
        host: "127.0.0.1",
        port,
        path: `${url.pathname}${url.search}`,
        headers: { ...headers, host: url.host },
      },
      callback,
    );
  };
  return request as unknown as typeof http.request;
}

const fetcherFor = (
  port: number,
  extra: { readonly timeoutMs?: number; readonly maxBytes?: number } = {},
) => createPageFetcher({ resolve: resolveTo(PUBLIC_V4), request: viaLocal(port), ...extra });

const signal = (): AbortSignal => new AbortController().signal;

describe("isPublicAddress", () => {
  it("accepts public IPv4 and IPv6 addresses", () => {
    expect(isPublicAddress(PUBLIC_V4)).toBe(true);
    expect(isPublicAddress("1.1.1.1")).toBe(true);
    expect(isPublicAddress("2606:4700:4700::1111")).toBe(true);
  });

  it("refuses private, loopback, link-local, shared, multicast and mapped addresses", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.1",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
      "not-an-address",
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });
});

describe("parsePublicUrl", () => {
  it("accepts http and https on their default ports and drops the fragment", () => {
    const parsed = parsePublicUrl("https://example.com:443/a?b=1#part");
    expect("ok" in parsed && parsed.ok.toString()).toBe("https://example.com/a?b=1");
    expect("ok" in parsePublicUrl("http://example.com/")).toBe(true);
  });

  it("refuses other schemes, ports, credentials, local names and private literal addresses", () => {
    for (const raw of [
      "ftp://example.com/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://user:pass@example.com/",
      "http://example.com:8080/",
      "http://localhost/",
      "http://api.localhost/",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://0x7f.1/",
      "http://2130706433/",
      "http://169.254.169.254/latest/meta-data/",
    ]) {
      expect(parsePublicUrl(raw), raw).toEqual({ refuse: "URL_NOT_ALLOWED" });
    }
  });

  it("refuses what is not a URL or is too long as URL_INVALID", () => {
    expect(parsePublicUrl("not a url")).toEqual({ refuse: "URL_INVALID" });
    expect(parsePublicUrl(`https://example.com/${"a".repeat(2048)}`)).toEqual({
      refuse: "URL_INVALID",
    });
  });
});

describe("check", () => {
  it("accepts a name whose every address is public", async () => {
    const pages = createPageFetcher({ resolve: resolveTo(PUBLIC_V4, "2606:4700:4700::1111") });
    expect("ok" in (await pages.check("https://example.com/"))).toBe(true);
  });

  it("refuses a name with any address that is not public", async () => {
    const pages = createPageFetcher({ resolve: resolveTo(PUBLIC_V4, "10.0.0.5") });
    expect(await pages.check("https://example.com/")).toEqual({ refuse: "URL_NOT_ALLOWED" });
  });

  it("refuses a name that does not resolve, or resolves to nothing, as HOST_UNKNOWN", async () => {
    const failing = createPageFetcher({ resolve: () => Promise.reject(new Error("ENOTFOUND")) });
    expect(await failing.check("https://nowhere.example/")).toEqual({ refuse: "HOST_UNKNOWN" });
    const empty = createPageFetcher({ resolve: resolveTo() });
    expect(await empty.check("https://nowhere.example/")).toEqual({ refuse: "HOST_UNKNOWN" });
  });
});

describe("guardedLookup", () => {
  const lookupOnce = (resolve: ResolveAll, isAll: boolean) =>
    new Promise<{ readonly error: Error | null; readonly address: unknown }>((done) => {
      const lookup = guardedLookup(resolve) as unknown as (
        hostname: string,
        options: { readonly all: boolean },
        callback: (error: Error | null, address: unknown) => void,
      ) => void;
      lookup("example.com", { all: isAll }, (error, address) => {
        done({ error, address });
      });
    });

  it("gives the public addresses, one or all as asked", async () => {
    expect((await lookupOnce(resolveTo(PUBLIC_V4), false)).address).toBe(PUBLIC_V4);
    expect((await lookupOnce(resolveTo(PUBLIC_V4), true)).address).toEqual([
      { address: PUBLIC_V4, family: 4 },
    ]);
  });

  it("refuses when any address is not public", async () => {
    const { error } = await lookupOnce(resolveTo(PUBLIC_V4, "127.0.0.1"), true);
    expect(error).toMatchObject({ code: "ADDRESS_NOT_ALLOWED" });
  });
});

describe("fetch", () => {
  it("returns the page's status, type and body", async () => {
    const { port } = await startPages((_request, response) => {
      response.writeHead(404, { "content-type": "text/html; charset=utf-8" });
      response.end("<p>missing</p>");
    });
    const result = await fetcherFor(port).fetch(new URL("https://example.com/a?b=1"), signal());
    expect(result).toEqual({
      ok: {
        url: "https://example.com/a?b=1",
        status: 404,
        contentType: "text/html; charset=utf-8",
        body: Buffer.from("<p>missing</p>"),
        isTruncated: false,
      },
    });
  });

  it("follows a relative redirect and reports the final URL", async () => {
    const { port, hits } = await startPages((request, response) => {
      if (request.url === "/old") {
        response.writeHead(301, { location: "/new" });
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("moved here");
    });
    const result = await fetcherFor(port).fetch(new URL("https://example.com/old"), signal());
    expect("ok" in result && result.ok.url).toBe("https://example.com/new");
    expect(hits).toEqual(["/old", "/new"]);
  });

  it("stops at a redirect to a private address without following it", async () => {
    const { port, hits } = await startPages((_request, response) => {
      response.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" });
      response.end();
    });
    const result = await fetcherFor(port).fetch(new URL("https://example.com/"), signal());
    expect(result).toEqual({ failed: "ADDRESS_NOT_ALLOWED" });
    expect(hits).toEqual(["/"]);
  });

  it("gives up after three redirects", async () => {
    const { port, hits } = await startPages((request, response) => {
      response.writeHead(302, { location: `${request.url ?? ""}x` });
      response.end();
    });
    const result = await fetcherFor(port).fetch(new URL("https://example.com/"), signal());
    expect(result).toEqual({ failed: "TOO_MANY_REDIRECTS" });
    expect(hits).toHaveLength(4);
  });

  it("never connects to a name that resolves to a private address", async () => {
    const { port, hits } = await startPages((_request, response) => {
      response.end("secret");
    });
    const pages = createPageFetcher({ resolve: resolveTo("127.0.0.1") });
    const result = await pages.fetch(new URL(`http://inside.example:${String(port)}/`), signal());
    expect(result).toEqual({ failed: "ADDRESS_NOT_ALLOWED" });
    expect(hits).toEqual([]);
  });

  it("keeps only the start of a page above the size cap", async () => {
    const { port } = await startPages((_request, response) => {
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("x".repeat(5000));
    });
    const result = await fetcherFor(port, { maxBytes: 1000 }).fetch(
      new URL("https://example.com/"),
      signal(),
    );
    expect("ok" in result && result.ok.body.length).toBe(1000);
    expect("ok" in result && result.ok.isTruncated).toBe(true);
  });

  it("decodes a gzip page and refuses an encoding it does not know", async () => {
    const { port } = await startPages((request, response) => {
      if (request.url === "/gzip") {
        response.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
        response.end(gzipSync("unzipped text"));
        return;
      }
      response.writeHead(200, { "content-type": "text/plain", "content-encoding": "zstd-x" });
      response.end("??");
    });
    const pages = fetcherFor(port);
    const zipped = await pages.fetch(new URL("https://example.com/gzip"), signal());
    expect("ok" in zipped && zipped.ok.body.toString()).toBe("unzipped text");
    expect(await pages.fetch(new URL("https://example.com/other"), signal())).toEqual({
      failed: "ENCODING_UNSUPPORTED",
    });
  });

  it("answers PAGE_TIMEOUT when the page does not answer in time", async () => {
    const { port } = await startPages(() => {
      // Never answers.
    });
    const result = await fetcherFor(port, { timeoutMs: 100 }).fetch(
      new URL("https://example.com/"),
      signal(),
    );
    expect(result).toEqual({ failed: "PAGE_TIMEOUT" });
  });

  it("throws when the caller aborts, so a left call is not answered", async () => {
    const { port } = await startPages(() => {
      // Never answers.
    });
    const controller = new AbortController();
    const pending = fetcherFor(port).fetch(new URL("https://example.com/"), controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});

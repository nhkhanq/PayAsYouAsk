// Fetches a public web page for a paid tool without letting a caller reach the service's own network.
// Every address a name resolves to must be public, both when a URL is checked before the charge and
// again when the connection is made (so a name cannot resolve to a public address first and a
// private one later). Redirects are followed by hand, each new URL checked the same way.
import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { Transform } from "node:stream";
import zlib from "node:zlib";

export const PAGE_MAX_BYTES = 2 * 1024 * 1024;
export const PAGE_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
const URL_MAX_LENGTH = 2048;
const ALLOWED_PORTS: Readonly<Record<string, string>> = { "http:": "80", "https:": "443" };
const USER_AGENT = "PayAsYouAsk-tools/1 (fetch-page)";

export type ResolvedAddress = { readonly address: string; readonly family: number };
export type ResolveAll = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export type UrlRefusalCode = "URL_INVALID" | "URL_NOT_ALLOWED" | "HOST_UNKNOWN";
export type UrlCheck = { readonly ok: URL } | { readonly refuse: UrlRefusalCode };

export type FetchedPage = {
  readonly url: string;
  readonly status: number;
  readonly contentType: string;
  readonly body: Buffer;
  /** The page was longer than `PAGE_MAX_BYTES`: only its start is kept. */
  readonly isTruncated: boolean;
};

/** Something about the page, not the service: the caller's URL led nowhere usable. */
export type PageFailureCode =
  | "ADDRESS_NOT_ALLOWED"
  | "TOO_MANY_REDIRECTS"
  | "PAGE_UNREACHABLE"
  | "PAGE_TIMEOUT"
  | "ENCODING_UNSUPPORTED";

export type PageResult = { readonly ok: FetchedPage } | { readonly failed: PageFailureCode };

export type PageFetcher = {
  /** Before any charge: syntax, scheme, port, and that every address of the name is public. */
  readonly check: (raw: string) => Promise<UrlCheck>;
  readonly fetch: (url: URL, signal: AbortSignal) => Promise<PageResult>;
};

// Private, shared, loopback, link-local, documentation, benchmark, multicast and reserved ranges
// (IANA special-purpose registries). An IPv4-mapped IPv6 address is checked as its IPv4 address.
const BLOCKED = new net.BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  // NAT64 and 6to4 embed an IPv4 address that could be a private one.
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 0) return false;
  return !BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6");
}

const bareHost = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

/** Syntax only: http(s), the default port, no credentials, and no address that is not public. */
export function parsePublicUrl(raw: string): UrlCheck {
  if (raw.length > URL_MAX_LENGTH) return { refuse: "URL_INVALID" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // Not a URL is the caller's mistake, answered as URL_INVALID.
    return { refuse: "URL_INVALID" };
  }
  const defaultPort = ALLOWED_PORTS[url.protocol];
  if (defaultPort === undefined) return { refuse: "URL_NOT_ALLOWED" };
  if (url.username !== "" || url.password !== "") return { refuse: "URL_NOT_ALLOWED" };
  if (url.port !== "" && url.port !== defaultPort) return { refuse: "URL_NOT_ALLOWED" };
  const host = bareHost(url.hostname);
  if (host === "" || host.toLowerCase() === "localhost" || host.endsWith(".localhost")) {
    return { refuse: "URL_NOT_ALLOWED" };
  }
  if (net.isIP(host) !== 0 && !isPublicAddress(host)) return { refuse: "URL_NOT_ALLOWED" };
  url.hash = "";
  return { ok: url };
}

class AddressNotAllowedError extends Error {
  override readonly name = "AddressNotAllowedError";
  readonly code = "ADDRESS_NOT_ALLOWED";
}

const allPublic = (addresses: readonly ResolvedAddress[]): boolean =>
  addresses.length > 0 && addresses.every(({ address }) => isPublicAddress(address));

/** The connection's own lookup: refuses a name with any address that is not public. */
export function guardedLookup(resolve: ResolveAll): net.LookupFunction {
  const lookup = (
    hostname: string,
    options: { readonly all?: boolean },
    callback: (error: Error | null, address: unknown, family?: number) => void,
  ): void => {
    resolve(hostname).then(
      (addresses) => {
        const first = addresses[0];
        if (!allPublic(addresses) || first === undefined) {
          callback(new AddressNotAllowedError("ADDRESS_NOT_ALLOWED"), undefined);
          return;
        }
        if (options.all === true) callback(null, addresses);
        else callback(null, first.address, first.family);
      },
      (error: unknown) => {
        callback(error instanceof Error ? error : new Error("lookup failed"), undefined);
      },
    );
  };
  return lookup as unknown as net.LookupFunction;
}

const systemResolve: ResolveAll = (hostname) =>
  dnsLookup(hostname, { all: true, order: "verbatim" });

function decoderFor(encoding: string | undefined): Transform | "identity" | undefined {
  const name = (encoding ?? "identity").trim().toLowerCase();
  if (name === "identity" || name === "") return "identity";
  if (name === "gzip" || name === "x-gzip") return zlib.createGunzip();
  if (name === "deflate") return zlib.createInflate();
  if (name === "br") return zlib.createBrotliDecompress();
  return undefined;
}

async function readCapped(
  source: AsyncIterable<Buffer>,
  maxBytes: number,
  stop: () => void,
): Promise<{ readonly body: Buffer; readonly isTruncated: boolean }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    const room = maxBytes - size;
    if (chunk.length > room) {
      if (room > 0) chunks.push(chunk.subarray(0, room));
      stop();
      return { body: Buffer.concat(chunks), isTruncated: true };
    }
    chunks.push(chunk);
    size += chunk.length;
  }
  return { body: Buffer.concat(chunks), isTruncated: false };
}

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");

export function createPageFetcher(
  options: {
    readonly resolve?: ResolveAll;
    readonly timeoutMs?: number;
    readonly maxBytes?: number;
    /** Tests only: plain-HTTP requests to a local test server. Never set it in the service. */
    readonly request?: typeof http.request;
  } = {},
): PageFetcher {
  const resolve = options.resolve ?? systemResolve;
  const timeoutMs = options.timeoutMs ?? PAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? PAGE_MAX_BYTES;
  const lookup = guardedLookup(resolve);

  const check = async (raw: string): Promise<UrlCheck> => {
    const parsed = parsePublicUrl(raw);
    if ("refuse" in parsed) return parsed;
    const host = bareHost(parsed.ok.hostname);
    if (net.isIP(host) !== 0) return parsed;
    let addresses: readonly ResolvedAddress[];
    try {
      addresses = await resolve(host);
    } catch {
      // A name that does not resolve now is refused before anything is charged.
      return { refuse: "HOST_UNKNOWN" };
    }
    if (addresses.length === 0) return { refuse: "HOST_UNKNOWN" };
    return allPublic(addresses) ? parsed : { refuse: "URL_NOT_ALLOWED" };
  };

  const requestOnce = (url: URL, signal: AbortSignal): Promise<http.IncomingMessage> =>
    new Promise((resolveResponse, reject) => {
      const request = options.request ?? (url.protocol === "https:" ? https.request : http.request);
      const outgoing = request(
        url,
        {
          method: "GET",
          lookup,
          signal,
          agent: false,
          headers: {
            "user-agent": USER_AGENT,
            accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
            "accept-encoding": "gzip, deflate, br",
          },
        },
        resolveResponse,
      );
      outgoing.on("error", reject);
      outgoing.end();
    });

  const fetchPage = async (start: URL, callerSignal: AbortSignal): Promise<PageResult> => {
    const signal = AbortSignal.any([callerSignal, AbortSignal.timeout(timeoutMs)]);
    let url = start;
    for (let hop = 0; ; hop += 1) {
      let response: http.IncomingMessage;
      try {
        response = await requestOnce(url, signal);
      } catch (error) {
        callerSignal.throwIfAborted();
        if (error instanceof AddressNotAllowedError) return { failed: "ADDRESS_NOT_ALLOWED" };
        return { failed: isAbort(error) ? "PAGE_TIMEOUT" : "PAGE_UNREACHABLE" };
      }
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location !== undefined) {
        response.resume();
        if (hop >= MAX_REDIRECTS) return { failed: "TOO_MANY_REDIRECTS" };
        let next: string;
        try {
          next = new URL(location, url).toString();
        } catch {
          // A redirect to something that is not a URL leads nowhere.
          return { failed: "PAGE_UNREACHABLE" };
        }
        const parsed = parsePublicUrl(next);
        if ("refuse" in parsed) return { failed: "ADDRESS_NOT_ALLOWED" };
        url = parsed.ok;
        continue;
      }
      const decoder = decoderFor(response.headers["content-encoding"]);
      if (decoder === undefined) {
        response.destroy();
        return { failed: "ENCODING_UNSUPPORTED" };
      }
      const source = decoder === "identity" ? response : response.pipe(decoder);
      try {
        const { body, isTruncated } = await readCapped(
          source as AsyncIterable<Buffer>,
          maxBytes,
          () => {
            response.destroy();
            if (decoder !== "identity") decoder.destroy();
          },
        );
        return {
          ok: {
            url: url.toString(),
            status,
            contentType: response.headers["content-type"] ?? "",
            body,
            isTruncated,
          },
        };
      } catch (error) {
        callerSignal.throwIfAborted();
        return { failed: isAbort(error) || signal.aborted ? "PAGE_TIMEOUT" : "PAGE_UNREACHABLE" };
      }
    }
  };

  return { check, fetch: fetchPage };
}

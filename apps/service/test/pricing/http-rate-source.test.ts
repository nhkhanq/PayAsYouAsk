import { describe, expect, it } from "vitest";
import {
  createHttpRateSource,
  createUsdPerCkbParser,
  RATE_BODY_MAX_BYTES,
  type HttpRateSourceError,
} from "#src/pricing/http-rate-source.ts";

const NOW_MS = 1_800_000_000_000;
const URL_WITH_KEY = "https://rates.example.invalid/ckb?apikey=SECRET-KEY";

// Assumption of the fake: it answers like fetch does, with a Response, and honours the abort signal.
function sourceFor(fetchImpl: typeof fetch, timeoutMs = 1000) {
  const errors: HttpRateSourceError[] = [];
  const source = createHttpRateSource({
    name: "primary",
    url: URL_WITH_KEY,
    fetch: fetchImpl,
    timeoutMs,
    parse: createUsdPerCkbParser(["ckb", "usd"]),
    now: () => NOW_MS,
    onError: (code) => errors.push(code),
  });
  return { source, errors };
}
const json =
  (body: unknown, status = 200): typeof fetch =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("createUsdPerCkbParser", () => {
  const parse = createUsdPerCkbParser(["ckb", "usd"]);

  it("reads 0.001 USD per CKB as 0.1 US cent, 100,000 micro US cents", () => {
    expect(parse({ ckb: { usd: 0.001 } })).toBe(100_000n);
    expect(parse({ ckb: { usd: "0.001" } })).toBe(100_000n);
  });

  it("rejects a body that is not an object, a missing field and a wrong type", () => {
    for (const body of [
      null,
      1,
      "x",
      [],
      {},
      { ckb: {} },
      { ckb: { usd: null } },
      { ckb: { usd: {} } },
    ]) {
      expect(parse(body)).toBeUndefined();
    }
  });

  it("rejects NaN, infinity, zero, negative and malformed text", () => {
    for (const usd of [Number.NaN, Number.POSITIVE_INFINITY, 0, -0.001, "-1", "abc", "1e-3", ""]) {
      expect(parse({ ckb: { usd } })).toBeUndefined();
    }
  });

  it("does not follow inherited keys", () => {
    expect(createUsdPerCkbParser(["toString"])({})).toBeUndefined();
  });
});

describe("createHttpRateSource", () => {
  it("returns the parsed rate stamped with the injected clock", async () => {
    const { source } = sourceFor(json({ ckb: { usd: 0.001 } }));
    expect(await source.read()).toEqual({
      ckbRateMicroUsdCentsPerCkb: 100_000n,
      observedAtMs: NOW_MS,
    });
  });

  it("returns undefined on a non-2xx answer", async () => {
    const { source, errors } = sourceFor(json({ ckb: { usd: 0.001 } }, 500));
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["HTTP_STATUS"]);
  });

  it("returns undefined, not a throw, when the network fails", async () => {
    const { source, errors } = sourceFor(() => Promise.reject(new TypeError("fetch failed")));
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["FETCH_FAILED"]);
  });

  it("returns undefined when the body is not JSON", async () => {
    const { source, errors } = sourceFor(() => Promise.resolve(new Response("<html>")));
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["BODY_INVALID"]);
  });

  it("returns undefined when the body holds no usable rate", async () => {
    const { source, errors } = sourceFor(json({ ckb: { usd: -1 } }));
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["RATE_UNUSABLE"]);
  });

  it("asks fetch to refuse redirects", async () => {
    const seen: (RequestInit | undefined)[] = [];
    const { source } = sourceFor((_input, init) => {
      seen.push(init);
      return Promise.resolve(new Response(JSON.stringify({ ckb: { usd: 0.001 } })));
    });
    await source.read();
    expect(seen[0]?.redirect).toBe("error");
  });

  it("refuses a body over 64 KiB with BODY_TOO_LARGE", async () => {
    const huge = JSON.stringify({ ckb: { usd: 0.001 }, pad: "x".repeat(RATE_BODY_MAX_BYTES) });
    const { source, errors } = sourceFor(() => Promise.resolve(new Response(huge)));
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["BODY_TOO_LARGE"]);
  });

  it("gives up after the timeout", async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const { source, errors } = sourceFor(hanging, 20);
    expect(await source.read()).toBeUndefined();
    expect(errors).toEqual(["FETCH_FAILED"]);
  });

  it("never reports the URL or its key", async () => {
    const { source, errors } = sourceFor(() => Promise.reject(new Error(URL_WITH_KEY)));
    await source.read();
    expect(JSON.stringify(errors)).not.toContain("SECRET-KEY");
  });
});

import type { ReadableStreamReadResult } from "node:stream/web";
import type { RateSource } from "#src/pricing/rate-source.ts";

export type HttpRateSourceError =
  "HTTP_STATUS" | "FETCH_FAILED" | "BODY_INVALID" | "BODY_TOO_LARGE" | "RATE_UNUSABLE";

export const RATE_BODY_MAX_BYTES = 64 * 1024;

/** Reads at most `maxBytes`; `undefined` when the body is larger. */
async function readBounded(response: Response, maxBytes: number): Promise<string | undefined> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let sizeBytes = 0;
  for (;;) {
    const result: ReadableStreamReadResult<Uint8Array> = await reader.read();
    if (result.done) break;
    const value: Uint8Array = result.value;
    sizeBytes += value.length;
    if (sizeBytes > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const MICRO_USD_CENTS_PER_USD = 100_000_000;
const MAX_FRACTION_DIGITS = 8;

/** Reads a USD price per CKB from a JSON field and returns micro US cents per CKB. */
export function createUsdPerCkbParser(
  fieldPath: readonly string[],
): (body: unknown) => bigint | undefined {
  return (body) => {
    let value: unknown = body;
    for (const key of fieldPath) {
      if (typeof value !== "object" || value === null || !Object.hasOwn(value, key))
        return undefined;
      value = (value as Record<string, unknown>)[key];
    }
    // A JSON number is already a float; it is cut to 1e-8 USD before it becomes an integer rate.
    const text =
      typeof value === "number" && Number.isFinite(value) && value > 0
        ? value.toFixed(MAX_FRACTION_DIGITS)
        : value;
    if (typeof text !== "string") return undefined;
    const match = /^(\d{1,12})(?:\.(\d{1,18}))?$/.exec(text);
    if (match === null) return undefined;
    const [, whole = "", fraction = ""] = match;
    const digits = fraction.padEnd(MAX_FRACTION_DIGITS, "0").slice(0, MAX_FRACTION_DIGITS);
    const rate = BigInt(whole) * BigInt(MICRO_USD_CENTS_PER_USD) + BigInt(digits);
    return rate > 0n ? rate : undefined;
  };
}

export function createHttpRateSource(options: {
  readonly name: string;
  readonly url: string;
  readonly fetch: typeof fetch;
  readonly timeoutMs: number;
  /** Receives the parsed JSON as `unknown`; `undefined` when it holds no usable rate. */
  readonly parse: (body: unknown) => bigint | undefined;
  readonly now: () => number;
  /** Receives a code only: never the URL, which may carry a key, nor the body. */
  readonly onError?: (code: HttpRateSourceError) => void;
}): RateSource {
  const { name, url, timeoutMs, parse, now, onError } = options;
  const report = (code: HttpRateSourceError): void => {
    onError?.(code);
  };
  return {
    name,
    async read() {
      let body: unknown;
      try {
        const response = await options.fetch(url, {
          signal: AbortSignal.timeout(timeoutMs),
          // A redirect could send the request somewhere the operator did not configure.
          redirect: "error",
        });
        if (!response.ok) {
          report("HTTP_STATUS");
          return undefined;
        }
        const text = await readBounded(response, RATE_BODY_MAX_BYTES);
        if (text === undefined) {
          report("BODY_TOO_LARGE");
          return undefined;
        }
        body = JSON.parse(text);
      } catch (error) {
        // A timeout, a network error or a body that is not JSON all mean no reading this round.
        report(error instanceof SyntaxError ? "BODY_INVALID" : "FETCH_FAILED");
        return undefined;
      }
      const rate = parse(body);
      if (rate === undefined || rate <= 0n) {
        report("RATE_UNUSABLE");
        return undefined;
      }
      return { ckbRateMicroUsdCentsPerCkb: rate, observedAtMs: now() };
    },
  };
}

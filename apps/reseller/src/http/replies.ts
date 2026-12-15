import type { IncomingMessage } from "node:http";

export type Reply = {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  /** Sent as the page instead of `body` as JSON. */
  readonly html?: string;
};

/** Answers the requests it knows; `undefined` leaves the request to the next route. */
export type Route = (request: IncomingMessage, path: string) => Promise<Reply | undefined>;

const BODY_MAX_BYTES = 4 * 1024;
export const UNAVAILABLE_RETRY_AFTER_SEC = 5;
export const UNCONFIRMED_RETRY_AFTER_SEC = 10;
export const CODE_MAX_LENGTH = 100;

// The page has no script and loads only the app's fonts from its own origin; its one style element
// is inline. Its one form posts to the kit itself.
export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'self'; " +
    "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const error = (status: number, code: string): Reply => ({ status, body: { error: code } });

export async function readText(
  request: IncomingMessage,
): Promise<Reply | { readonly text: string }> {
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    sizeBytes += chunk.length;
    if (sizeBytes > BODY_MAX_BYTES) return error(400, "BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  return { text: Buffer.concat(chunks).toString("utf8") };
}

export async function readJson(
  request: IncomingMessage,
): Promise<Reply | { readonly json: unknown }> {
  const body = await readText(request);
  if (!("text" in body)) return body;
  try {
    return { json: JSON.parse(body.text) as unknown };
  } catch {
    // Converted to an outcome: a body that is not JSON is the client's error.
    return error(400, "BODY_INVALID");
  }
}

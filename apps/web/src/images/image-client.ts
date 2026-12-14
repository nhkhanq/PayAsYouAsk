import {
  FETCH_OPTIONS,
  isRecord,
  readChallenge,
  type ChatChallenge,
} from "#src/chat/service-client.ts";
import type { FetchFn } from "#src/reseller-client.ts";
import type { ImageAspectRatio } from "#src/images/aspect-ratio.ts";

export type ImageRequest = {
  readonly model: string;
  readonly prompt: string;
  readonly idempotencyKey: string;
  /** Square when left out. */
  readonly aspectRatio?: ImageAspectRatio;
};

export type ImageReply =
  | { readonly challenge: ChatChallenge }
  | { readonly refuse: string }
  | { readonly unavailable: "SERVICE_UNAVAILABLE" };

export type NotChargedReason =
  | "GENERATION_FAILED"
  | "CONTENT_REFUSED"
  | "HOLD_LIMIT_REACHED"
  | "INVOICE_EXPIRED"
  | "SERVICE_STOPPING";

type OpenStatus = "awaiting_payment" | "generating" | "unconfirmed" | "delivered";

export type ImageJobStatus =
  | { readonly status: OpenStatus }
  | { readonly status: "not_charged"; readonly reason: NotChargedReason }
  | { readonly unknown: "JOB_UNKNOWN" }
  | { readonly unavailable: "SERVICE_UNAVAILABLE" };

export type ImageContent =
  | { readonly ok: Blob; readonly isSimulated: boolean }
  | { readonly refuse: string }
  | { readonly unavailable: "SERVICE_UNAVAILABLE" };

const UNAVAILABLE = { unavailable: "SERVICE_UNAVAILABLE" } as const;
const CODE_PATTERN = /^[A-Z_]{1,64}$/;
const OUTPOINT_PATTERN = /^0x[0-9a-f]{72}$/;
// A video is delivered on the same paid-on-delivery path as an image.
const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "video/mp4",
]);
const OPEN_STATUSES: readonly OpenStatus[] = [
  "awaiting_payment",
  "generating",
  "unconfirmed",
  "delivered",
];
const REASONS: readonly NotChargedReason[] = [
  "GENERATION_FAILED",
  "CONTENT_REFUSED",
  "HOLD_LIMIT_REACHED",
  "INVOICE_EXPIRED",
  "SERVICE_STOPPING",
];

const isOneOf = <T extends string>(listed: readonly T[], value: unknown): value is T =>
  listed.some((item) => item === value);

const hashPath = (paymentHash: string): string => paymentHash.replace(/^0x/, "");

const codeOf = (body: unknown): string | undefined =>
  isRecord(body) && typeof body.error === "string" && CODE_PATTERN.test(body.error)
    ? body.error
    : undefined;

export async function requestImage(
  fetchFn: FetchFn,
  baseUrl: string,
  request: ImageRequest,
): Promise<ImageReply> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/images`, {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": request.idempotencyKey },
      body: JSON.stringify({
        model: request.model,
        prompt: request.prompt,
        ...(request.aspectRatio === undefined ? {} : { aspectRatio: request.aspectRatio }),
      }),
      ...FETCH_OPTIONS,
    });
    const body: unknown = await response.json();
    if (response.status === 402) {
      const challenge = readChallenge(response.headers.get("www-authenticate"), body);
      return challenge === undefined ? UNAVAILABLE : { challenge };
    }
    const code = codeOf(body);
    return response.status >= 500 || code === undefined ? UNAVAILABLE : { refuse: code };
  } catch {
    // No invoice was handed out, so nothing can have been paid.
    // A lost status reply is read again; it never changes what was paid.
    // The image can be fetched again with the same token until it expires; it is charged once.
    return UNAVAILABLE;
  }
}

function readStatus(body: unknown): ImageJobStatus {
  if (!isRecord(body)) return UNAVAILABLE;
  const { status, reason } = body;
  if (status === "not_charged" && isOneOf(REASONS, reason)) return { status, reason };
  return isOneOf(OPEN_STATUSES, status) ? { status } : UNAVAILABLE;
}

export async function fetchImageStatus(
  fetchFn: FetchFn,
  baseUrl: string,
  paymentHash: string,
): Promise<ImageJobStatus> {
  try {
    const url = `${baseUrl}/v1/images/${hashPath(paymentHash)}`;
    const response = await fetchFn(url, { method: "GET", ...FETCH_OPTIONS });
    if (response.status === 404) return { unknown: "JOB_UNKNOWN" };
    return response.ok ? readStatus(await response.json()) : UNAVAILABLE;
  } catch {
    return UNAVAILABLE;
  }
}

export async function fetchImageContent(
  fetchFn: FetchFn,
  baseUrl: string,
  paymentHash: string,
  authorization: string,
): Promise<ImageContent> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/images/${hashPath(paymentHash)}/content`, {
      method: "GET",
      headers: { authorization },
      ...FETCH_OPTIONS,
    });
    if (!response.ok) {
      const code = response.status >= 500 ? undefined : codeOf(await response.json());
      return code === undefined ? UNAVAILABLE : { refuse: code };
    }
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    if (!IMAGE_TYPES.has(type)) return UNAVAILABLE;
    const isSimulated = response.headers.get("x-simulated") === "true";
    return { ok: await response.blob(), isSimulated };
  } catch {
    return UNAVAILABLE;
  }
}

/** The service's hold channel for this reseller, or undefined to pay without pinning. */
export function fetchHoldChannel(
  fetchFn: FetchFn,
  baseUrl: string,
  resellerPubkey: string,
): Promise<string | undefined> {
  return fetchServiceChannel(fetchFn, baseUrl, resellerPubkey, "holdChannelOutpoint");
}

/**
 * The service's channel from this reseller for one kind of payment: chat goes where the reseller
 * has the most to forward, holds take another. Undefined: pay without pinning.
 */
export async function fetchServiceChannel(
  fetchFn: FetchFn,
  baseUrl: string,
  resellerPubkey: string,
  field: "chatChannelOutpoint" | "holdChannelOutpoint",
): Promise<string | undefined> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/routes`, { method: "GET", ...FETCH_OPTIONS });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.routes)) return undefined;
    const routes: readonly unknown[] = body.routes;
    const route = routes.find(
      (listed) => isRecord(listed) && listed.resellerPubkey === resellerPubkey,
    );
    const outpoint = isRecord(route) ? route[field] : undefined;
    return typeof outpoint === "string" && OUTPOINT_PATTERN.test(outpoint) ? outpoint : undefined;
  } catch {
    // Without the route the payment is not pinned; it is still one payment of the same invoice.
    return undefined;
  }
}

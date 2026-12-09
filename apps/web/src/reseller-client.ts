import { parseVoucherCode } from "@payasyouask/core";

export const GIFT_REPLY_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
  "VOUCHER_UNKNOWN",
  "VOUCHER_USED",
  "GIFT_NOT_REGIFTABLE",
] as const;
export type GiftReplyRefusalCode = (typeof GIFT_REPLY_REFUSAL_CODES)[number];

export type MadeGift = { readonly giftCode: string; readonly expiresAtMs: number };

export type CreateGiftResult =
  | { readonly ok: MadeGift }
  | { readonly refuse: GiftReplyRefusalCode }
  /** No answer, or one the app cannot read: the voucher may or may not have a gift now. */
  | { readonly unavailable: "RESELLER_UNAVAILABLE" };

export type FetchFn = (input: string, init: RequestInit) => Promise<Response>;

const UNAVAILABLE = { unavailable: "RESELLER_UNAVAILABLE" } as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isRefusalCode(value: unknown): value is GiftReplyRefusalCode {
  return (GIFT_REPLY_REFUSAL_CODES as readonly unknown[]).includes(value);
}

function readMadeGift(body: unknown): MadeGift | undefined {
  if (!isRecord(body)) return undefined;
  const { giftCode, expiresAtMs } = body;
  if (typeof giftCode !== "string" || !("ok" in parseVoucherCode(giftCode))) return undefined;
  if (typeof expiresAtMs !== "number" || !Number.isSafeInteger(expiresAtMs)) return undefined;
  return { giftCode, expiresAtMs };
}

// The giver's own code goes in the body only, never in the URL, so no proxy or access log keeps it.
export async function createGift(
  fetchFn: FetchFn,
  resellerUrl: string,
  code: string,
): Promise<CreateGiftResult> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetchFn(`${resellerUrl.replace(/\/+$/, "")}/v1/gifts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    body = await response.json();
  } catch {
    // Converted to an outcome: no answer, or an answer that is not JSON.
    return UNAVAILABLE;
  }
  if (response.status === 201) {
    const made = readMadeGift(body);
    return made === undefined ? UNAVAILABLE : { ok: made };
  }
  if (isRecord(body) && isRefusalCode(body.error)) return { refuse: body.error };
  return UNAVAILABLE;
}

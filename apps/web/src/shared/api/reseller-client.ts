import {
  CREDIT_HELD_BY,
  parseVoucherCode,
  VOUCHER_REDEEM_REFUSAL_CODES,
  type VoucherRedeemRefusalCode,
} from "@payasyouask/core";

export const GIFT_REPLY_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
  "VOUCHER_UNKNOWN",
  "VOUCHER_USED",
  "GIFT_NOT_REGIFTABLE",
  "GIFT_ALREADY_MADE",
] as const;
export type GiftReplyRefusalCode = (typeof GIFT_REPLY_REFUSAL_CODES)[number];

export type MadeGift = { readonly giftCode: string; readonly expiresAtMs: number };

export type CreateGiftResult =
  | { readonly ok: MadeGift }
  /** `expiresAtMs` with GIFT_ALREADY_MADE: when the voucher's live link expires. */
  | { readonly refuse: GiftReplyRefusalCode; readonly expiresAtMs?: number }
  /** No answer, or one the app cannot read: the voucher may or may not have a gift now. */
  | { readonly unavailable: "RESELLER_UNAVAILABLE" };

export const GIFT_STATES = ["waiting", "redeeming", "used", "expired"] as const;
/** `used`: its voucher was redeemed, by the link or by the giver's own code. */
export type GiftState = (typeof GIFT_STATES)[number];

export type GiftStatus =
  | { readonly state: GiftState; readonly expiresAtMs: number }
  /** Not a gift code the reseller knows. */
  | { readonly state: "unknown" };

export type CheckGiftsResult =
  { readonly ok: readonly GiftStatus[] } | { readonly unavailable: "RESELLER_UNAVAILABLE" };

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
  if (isRecord(body) && isRefusalCode(body.error)) {
    const { expiresAtMs } = body;
    return Number.isSafeInteger(expiresAtMs)
      ? { refuse: body.error, expiresAtMs: expiresAtMs as number }
      : { refuse: body.error };
  }
  return UNAVAILABLE;
}

function readGiftStatus(value: unknown): GiftStatus | undefined {
  if (!isRecord(value)) return undefined;
  const { state, expiresAtMs } = value;
  if (state === "unknown") return { state };
  if (!(GIFT_STATES as readonly unknown[]).includes(state)) return undefined;
  if (typeof expiresAtMs !== "number" || !Number.isSafeInteger(expiresAtMs)) return undefined;
  return { state: state as GiftState, expiresAtMs };
}

/** Where each gift link stands, in the order given; the codes go in the body only. */
export async function checkGifts(
  fetchFn: FetchFn,
  resellerUrl: string,
  codes: readonly string[],
): Promise<CheckGiftsResult> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetchFn(`${resellerUrl.replace(/\/+$/, "")}/v1/gifts/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ codes }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    body = await response.json();
  } catch {
    // Converted to an outcome: no answer, or an answer that is not JSON.
    return UNAVAILABLE;
  }
  if (response.status !== 200 || !isRecord(body) || !Array.isArray(body.gifts)) return UNAVAILABLE;
  if (body.gifts.length !== codes.length) return UNAVAILABLE;
  const statuses = body.gifts.map(readGiftStatus);
  if (statuses.some((status) => status === undefined)) return UNAVAILABLE;
  return { ok: statuses as GiftStatus[] };
}

export const REDEEM_UNAVAILABLE_CODES = ["RATE_UNAVAILABLE", "TRANSFER_UNAVAILABLE"] as const;
export type RedeemUnavailableCode = (typeof REDEEM_UNAVAILABLE_CODES)[number];

export type RedeemedTransfer = {
  readonly txHash: string;
  readonly amountShannons: bigint;
  readonly reserveShannons: bigint;
  readonly valueUsdCents: bigint;
  readonly isRateSimulated: boolean;
};

export type RedeemVoucherResult =
  | { readonly confirmed: RedeemedTransfer }
  /** "We can't confirm yet"; the same code and address again give the same transfer. */
  | { readonly unconfirmed: RedeemedTransfer; readonly isRejected: boolean }
  | { readonly refuse: VoucherRedeemRefusalCode }
  /** The kit's codes: nothing was sent. RESELLER_UNAVAILABLE: no readable answer, so unknown. */
  | { readonly unavailable: RedeemUnavailableCode | "RESELLER_UNAVAILABLE" };

const TX_HASH_PATTERN = /^0x[0-9a-f]{64}$/;
const UNSIGNED_INTEGER_PATTERN = /^\d{1,30}$/;

function isRedeemRefusalCode(value: unknown): value is VoucherRedeemRefusalCode {
  return (VOUCHER_REDEEM_REFUSAL_CODES as readonly unknown[]).includes(value);
}

function isRedeemUnavailableCode(value: unknown): value is RedeemUnavailableCode {
  return (REDEEM_UNAVAILABLE_CODES as readonly unknown[]).includes(value);
}

function readUnsignedInteger(value: unknown): bigint | undefined {
  return typeof value === "string" && UNSIGNED_INTEGER_PATTERN.test(value)
    ? BigInt(value)
    : undefined;
}

function readTransfer(body: Record<string, unknown>): RedeemedTransfer | undefined {
  const { txHash, rateSimulated } = body;
  const amountShannons = readUnsignedInteger(body.amountShannons);
  const reserveShannons = readUnsignedInteger(body.reserveShannons);
  const valueUsdCents = readUnsignedInteger(body.valueUsdCents);
  if (typeof txHash !== "string" || !TX_HASH_PATTERN.test(txHash)) return undefined;
  if (amountShannons === undefined || reserveShannons === undefined) return undefined;
  if (valueUsdCents === undefined || typeof rateSimulated !== "boolean") return undefined;
  return { txHash, amountShannons, reserveShannons, valueUsdCents, isRateSimulated: rateSimulated };
}

// The code goes in the body only, never in the URL, so no proxy or access log keeps it.
export async function redeemVoucher(
  fetchFn: FetchFn,
  resellerUrl: string,
  input: { readonly code: string; readonly address: string },
): Promise<RedeemVoucherResult> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetchFn(`${resellerUrl.replace(/\/+$/, "")}/v1/redeem`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: input.code, address: input.address }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    body = await response.json();
  } catch {
    // Converted to an outcome: no answer, or an answer that is not JSON.
    return UNAVAILABLE;
  }
  if (!isRecord(body)) return UNAVAILABLE;
  if (response.status === 200 && body.status === "confirmed") {
    const transfer = readTransfer(body);
    return transfer === undefined ? UNAVAILABLE : { confirmed: transfer };
  }
  if (response.status === 202 && body.status === "unconfirmed") {
    const transfer = readTransfer(body);
    if (transfer === undefined) return UNAVAILABLE;
    return { unconfirmed: transfer, isRejected: body.error === "TRANSFER_NOT_CONFIRMED" };
  }
  if (response.status === 503 && isRedeemUnavailableCode(body.error)) {
    return { unavailable: body.error };
  }
  if (isRedeemRefusalCode(body.error)) return { refuse: body.error };
  return UNAVAILABLE;
}

export const REDEEM_CREDIT_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
  "ACCOUNT_INVALID",
  "BODY_INVALID",
  "BODY_TOO_LARGE",
  "VOUCHER_UNKNOWN",
  "VOUCHER_USED",
  "CREDIT_CAP_REACHED",
  "CREDIT_VALUE_INVALID",
  "CREDIT_PAYMENT_FAILED",
  "VOUCHER_EXPIRED",
] as const;
export type RedeemCreditRefusalCode = (typeof REDEEM_CREDIT_REFUSAL_CODES)[number];

export type RedeemToCreditResult =
  | { readonly credited: { readonly valueUsdCents: bigint; readonly balanceUsdMicros: bigint } }
  /** "We can't confirm yet"; the same code and account again never pay twice. */
  | { readonly unconfirmed: { readonly valueUsdCents: bigint } }
  | { readonly refuse: RedeemCreditRefusalCode }
  | { readonly unavailable: "RESELLER_UNAVAILABLE" };

function isRedeemCreditRefusalCode(value: unknown): value is RedeemCreditRefusalCode {
  return (REDEEM_CREDIT_REFUSAL_CODES as readonly unknown[]).includes(value);
}

function readCreditReply(
  status: number,
  body: Record<string, unknown>,
): RedeemToCreditResult | undefined {
  if (body.heldBy !== CREDIT_HELD_BY) return undefined;
  const valueUsdCents = readUnsignedInteger(body.valueUsdCents);
  if (valueUsdCents === undefined) return undefined;
  if (status === 202 && body.status === "unconfirmed") return { unconfirmed: { valueUsdCents } };
  const balanceUsdMicros = readUnsignedInteger(body.balanceUsdMicros);
  if (status !== 200 || body.status !== "credited" || balanceUsdMicros === undefined) {
    return undefined;
  }
  return { credited: { valueUsdCents, balanceUsdMicros } };
}

// The code goes in the body only, never in the URL, so no proxy or access log keeps it.
export async function redeemToCredit(
  fetchFn: FetchFn,
  resellerUrl: string,
  input: { readonly code: string; readonly accountId: string },
): Promise<RedeemToCreditResult> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetchFn(`${resellerUrl.replace(/\/+$/, "")}/v1/redeem-credit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: input.code, accountId: input.accountId }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    body = await response.json();
  } catch {
    // Converted to an outcome: no answer, or an answer that is not JSON.
    return UNAVAILABLE;
  }
  if (!isRecord(body)) return UNAVAILABLE;
  if (response.status === 200 || response.status === 202) {
    return readCreditReply(response.status, body) ?? UNAVAILABLE;
  }
  if (response.status !== 503 && isRedeemCreditRefusalCode(body.error)) {
    return { refuse: body.error };
  }
  return UNAVAILABLE;
}

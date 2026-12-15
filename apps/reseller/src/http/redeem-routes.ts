import { CREDIT_HELD_BY, type VoucherRedeemRefusalCode } from "@payasyouask/core";
import {
  CODE_MAX_LENGTH,
  error,
  isRecord,
  readJson,
  type Reply,
  type Route,
  UNAVAILABLE_RETRY_AFTER_SEC,
  UNCONFIRMED_RETRY_AFTER_SEC,
} from "#src/http/replies.ts";
import type { ResellerServerOptions } from "#src/http/server-options.ts";
import type { RedeemCredit, RedeemCreditRefusalCode } from "#src/redeem/redeem-credit.ts";
import type { RedeemedTransfer } from "#src/redeem/redeem-voucher.ts";

const ADDRESS_MAX_LENGTH = 1000;
const ACCOUNT_MAX_LENGTH = 64;

const REFUSAL_STATUS: Readonly<Record<VoucherRedeemRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  ADDRESS_INVALID: 400,
  ADDRESS_NETWORK_MISMATCH: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  VOUCHER_EXPIRED: 410,
  VOUCHER_VALUE_TOO_SMALL: 422,
};

export const REFUSAL_MESSAGE: Readonly<Record<VoucherRedeemRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: "This is not a voucher code. Check what you typed.",
  VOUCHER_CHECKSUM_INVALID: "A character in this code is wrong. Check what you typed.",
  ADDRESS_INVALID: "This is not a CKB address.",
  ADDRESS_NETWORK_MISMATCH: "This address is not a testnet address.",
  VOUCHER_UNKNOWN: "This code was not issued by this reseller.",
  VOUCHER_USED: "This code was already used.",
  VOUCHER_EXPIRED: "This gift link has expired. Ask the person who sent it for a new one.",
  VOUCHER_VALUE_TOO_SMALL:
    "This voucher is worth too little to open a channel at today's rate. Nothing was sent; the code still works.",
};

const CREDIT_REFUSAL_STATUS: Readonly<Record<RedeemCreditRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  ACCOUNT_INVALID: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  CREDIT_CAP_REACHED: 409,
  CREDIT_VALUE_INVALID: 409,
  CREDIT_PAYMENT_FAILED: 409,
  VOUCHER_EXPIRED: 410,
};

const CREDIT_REFUSAL_MESSAGE: Readonly<Record<RedeemCreditRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: REFUSAL_MESSAGE.VOUCHER_FORMAT_INVALID,
  VOUCHER_CHECKSUM_INVALID: REFUSAL_MESSAGE.VOUCHER_CHECKSUM_INVALID,
  ACCOUNT_INVALID: "This is not a credit account.",
  VOUCHER_UNKNOWN: REFUSAL_MESSAGE.VOUCHER_UNKNOWN,
  VOUCHER_USED: REFUSAL_MESSAGE.VOUCHER_USED,
  CREDIT_CAP_REACHED:
    "This voucher would take your credit above its cap. Nothing was paid; the code still works.",
  CREDIT_VALUE_INVALID:
    "This voucher cannot become credit. Nothing was paid; the code still works.",
  CREDIT_PAYMENT_FAILED: "The payment did not go through. Nothing was paid; the code still works.",
  VOUCHER_EXPIRED: REFUSAL_MESSAGE.VOUCHER_EXPIRED,
};

function transferView(transfer: RedeemedTransfer, isRateSimulated: boolean) {
  return {
    txHash: transfer.txHash,
    amountShannons: String(transfer.amountShannons),
    reserveShannons: String(transfer.reserveShannons),
    valueUsdCents: String(transfer.valueUsdCents),
    rateSimulated: isRateSimulated,
  };
}

export function redeemRoutes(options: ResellerServerOptions): Route {
  const { redeemCredit, isRateSimulated } = options;

  const redeemReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code, address } = json;
    if (
      typeof code !== "string" ||
      typeof address !== "string" ||
      code.length > CODE_MAX_LENGTH ||
      address.length > ADDRESS_MAX_LENGTH
    ) {
      return error(400, "BODY_INVALID");
    }
    const result = await options.redeem({ code, address });
    if ("refuse" in result) {
      return {
        status: REFUSAL_STATUS[result.refuse],
        body: { error: result.refuse, message: REFUSAL_MESSAGE[result.refuse] },
      };
    }
    if ("unavailable" in result) {
      return {
        status: 503,
        body: { error: result.unavailable, message: "Nothing was sent. Try again shortly." },
        headers: { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SEC) },
      };
    }
    if ("confirmed" in result) {
      return {
        status: 200,
        body: { status: "confirmed", ...transferView(result.confirmed, isRateSimulated) },
      };
    }
    return {
      status: 202,
      body: {
        status: "unconfirmed",
        ...(result.isRejected ? { error: "TRANSFER_NOT_CONFIRMED" } : {}),
        message: "We can't confirm the transfer yet. Try again with the same code and address.",
        ...transferView(result.unconfirmed, isRateSimulated),
      },
      headers: { "retry-after": String(UNCONFIRMED_RETRY_AFTER_SEC) },
    };
  };

  const redeemCreditReply = async (redeemCredit: RedeemCredit, json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code, accountId } = json;
    if (
      typeof code !== "string" ||
      typeof accountId !== "string" ||
      code.length > CODE_MAX_LENGTH ||
      accountId.length > ACCOUNT_MAX_LENGTH
    ) {
      return error(400, "BODY_INVALID");
    }
    const result = await redeemCredit({ code, accountId });
    if ("refuse" in result) {
      return {
        status: CREDIT_REFUSAL_STATUS[result.refuse],
        body: { error: result.refuse, message: CREDIT_REFUSAL_MESSAGE[result.refuse] },
      };
    }
    if ("unavailable" in result) {
      return {
        status: 503,
        body: { error: result.unavailable, message: "Nothing was paid. Try again shortly." },
        headers: { "retry-after": String(UNAVAILABLE_RETRY_AFTER_SEC) },
      };
    }
    if ("credited" in result) {
      return {
        status: 200,
        body: {
          status: "credited",
          valueUsdCents: String(result.credited.valueUsdCents),
          balanceUsdMicros: String(result.credited.balanceUsdMicros),
          heldBy: CREDIT_HELD_BY,
        },
      };
    }
    return {
      status: 202,
      body: {
        status: "unconfirmed",
        message: "We can't confirm the credit yet. Try again with the same code and account.",
        valueUsdCents: String(result.unconfirmed.valueUsdCents),
        heldBy: CREDIT_HELD_BY,
      },
      headers: { "retry-after": String(UNCONFIRMED_RETRY_AFTER_SEC) },
    };
  };

  return async (request, path) => {
    if (path === "/v1/redeem-credit" && redeemCredit !== undefined) {
      if (request.method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
      const body = await readJson(request);
      return "json" in body ? redeemCreditReply(redeemCredit, body.json) : body;
    }
    if (path !== "/v1/redeem") return undefined;
    if (request.method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
    const body = await readJson(request);
    return "json" in body ? redeemReply(body.json) : body;
  };
}

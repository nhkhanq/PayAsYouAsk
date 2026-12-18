import { isOperator } from "#src/http/operator-auth.ts";
import {
  CODE_MAX_LENGTH,
  error,
  isRecord,
  readJson,
  type Reply,
  type Route,
} from "#src/http/replies.ts";
import type { ResellerServerOptions } from "#src/http/server-options.ts";
import { REFUSAL_MESSAGE } from "#src/http/redeem-routes.ts";
import type { GiftRefusalCode } from "#src/vouchers/make-gift.ts";

const VALUE_PATTERN = /^\d{1,7}$/;
// Enough for the links one person keeps on a device.
const GIFT_STATUS_MAX_CODES = 50;

const GIFT_REFUSAL_STATUS: Readonly<Record<GiftRefusalCode, number>> = {
  VOUCHER_FORMAT_INVALID: 400,
  VOUCHER_CHECKSUM_INVALID: 400,
  VOUCHER_UNKNOWN: 404,
  VOUCHER_USED: 409,
  GIFT_NOT_REGIFTABLE: 409,
  GIFT_ALREADY_MADE: 409,
};

const GIFT_REFUSAL_MESSAGE: Readonly<Record<GiftRefusalCode, string>> = {
  VOUCHER_FORMAT_INVALID: REFUSAL_MESSAGE.VOUCHER_FORMAT_INVALID,
  VOUCHER_CHECKSUM_INVALID: REFUSAL_MESSAGE.VOUCHER_CHECKSUM_INVALID,
  VOUCHER_UNKNOWN: REFUSAL_MESSAGE.VOUCHER_UNKNOWN,
  VOUCHER_USED: "This code was already used, so it cannot be given as a gift.",
  GIFT_NOT_REGIFTABLE: "This is a gift code. Redeem it; it cannot be given again.",
  GIFT_ALREADY_MADE:
    "This voucher already has a gift link that has not expired. Use that link, or make a new one after it expires.",
};

export function voucherRoutes(options: ResellerServerOptions): Route {
  const { logger } = options;

  const issueReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { count, valueUsdCents } = json;
    const value = String(valueUsdCents);
    const isValueShaped =
      (typeof valueUsdCents === "string" || typeof valueUsdCents === "number") &&
      VALUE_PATTERN.test(value);
    if (typeof count !== "number" || !isValueShaped) return error(400, "BODY_INVALID");
    const smallest = options.minVoucherUsdCents?.();
    if (smallest !== undefined && BigInt(value) < smallest) {
      return {
        status: 400,
        body: { error: "VOUCHER_VALUE_TOO_SMALL", minValueUsdCents: smallest.toString() },
      };
    }
    const result = await options.issue({ count, valueUsdCents: BigInt(value) });
    if ("refuse" in result) return error(400, result.refuse);
    logger.info("vouchers issued", {
      count: result.ok.length,
      valueUsdCents: BigInt(value),
      voucherIds: result.ok.map((voucher) => voucher.voucherId),
    });
    return {
      status: 201,
      body: {
        vouchers: result.ok.map((voucher) => ({
          code: voucher.code,
          voucherId: voucher.voucherId,
          valueUsdCents: String(voucher.valueUsdCents),
        })),
      },
    };
  };

  const giftReply = async (json: unknown): Promise<Reply> => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { code } = json;
    if (typeof code !== "string" || code.length > CODE_MAX_LENGTH) {
      return error(400, "BODY_INVALID");
    }
    const result = await options.gift({ code });
    if ("refuse" in result) {
      return {
        status: GIFT_REFUSAL_STATUS[result.refuse],
        body: {
          error: result.refuse,
          message: GIFT_REFUSAL_MESSAGE[result.refuse],
          ...(result.expiresAtMs === undefined ? {} : { expiresAtMs: result.expiresAtMs }),
        },
      };
    }
    logger.info("gift made", {
      voucherId: result.ok.voucherId,
      expiresAtMs: result.ok.expiresAtMs,
    });
    return {
      status: 201,
      body: { giftCode: result.ok.giftCode, expiresAtMs: result.ok.expiresAtMs },
    };
  };

  // Codes come in the body, never the address, so no proxy log or history holds them.
  const giftStatusReply = (json: unknown): Reply => {
    if (!isRecord(json)) return error(400, "BODY_INVALID");
    const { codes } = json;
    if (
      !Array.isArray(codes) ||
      codes.length === 0 ||
      codes.length > GIFT_STATUS_MAX_CODES ||
      !codes.every((code) => typeof code === "string" && code.length <= CODE_MAX_LENGTH)
    ) {
      return error(400, "BODY_INVALID");
    }
    const gifts = options.giftStatus(codes as readonly string[]).map((status) => ({
      state: status.state,
      expiresAtMs: status.state === "unknown" ? null : status.expiresAtMs,
    }));
    return { status: 200, body: { gifts } };
  };

  const replies: Readonly<Record<string, (json: unknown) => Reply | Promise<Reply>>> = {
    "/v1/vouchers": issueReply,
    "/v1/gifts": giftReply,
    "/v1/gifts/status": giftStatusReply,
  };
  return async (request, path) => {
    const replyTo = Object.hasOwn(replies, path) ? replies[path] : undefined;
    if (replyTo === undefined) return undefined;
    if (request.method !== "POST") return error(405, "METHOD_NOT_ALLOWED");
    if (path === "/v1/vouchers" && !isOperator(request, options.operatorToken)) {
      return error(401, "UNAUTHORIZED");
    }
    const body = await readJson(request);
    return "json" in body ? replyTo(body.json) : body;
  };
}

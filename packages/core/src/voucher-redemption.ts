import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { convertUsdCentsToShannons, SHANNONS_PER_CKB } from "#src/price-conversion.ts";
import { VOUCHER_BYTES, VoucherInputError } from "#src/voucher-code.ts";

// Kept on the opener's side of a one-way channel and returned to it at close (Fiber docs,
// unidirectional channels): the user's node needs it on top of the voucher's value.
export const ONE_WAY_CHANNEL_RESERVE_SHANNONS = 100n * SHANNONS_PER_CKB;

export const VOUCHER_REDEEM_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
  "VOUCHER_UNKNOWN",
  "VOUCHER_USED",
  "VOUCHER_EXPIRED",
  "ADDRESS_INVALID",
  "ADDRESS_NETWORK_MISMATCH",
] as const;
export type VoucherRedeemRefusalCode = (typeof VOUCHER_REDEEM_REFUSAL_CODES)[number];

export const REDEMPTION_AMOUNT_REFUSAL_CODES = [
  "VOUCHER_VALUE_NOT_INTEGER",
  "VOUCHER_VALUE_NOT_POSITIVE",
  "RATE_MISSING",
  "RATE_NOT_POSITIVE",
] as const;
export type RedemptionAmountRefusalCode = (typeof REDEMPTION_AMOUNT_REFUSAL_CODES)[number];

export type RedemptionAmount =
  { readonly ok: bigint } | { readonly refuse: RedemptionAmountRefusalCode };

export function redemptionAmountShannons(input: {
  readonly valueUsdCents: bigint;
  readonly ckbRateMicroUsdCentsPerCkb: bigint | undefined;
}): RedemptionAmount {
  const { valueUsdCents, ckbRateMicroUsdCentsPerCkb } = input;
  if (typeof valueUsdCents !== "bigint") return { refuse: "VOUCHER_VALUE_NOT_INTEGER" };
  if (valueUsdCents <= 0n) return { refuse: "VOUCHER_VALUE_NOT_POSITIVE" };
  const value = convertUsdCentsToShannons({
    priceUsdCents: valueUsdCents,
    ckbRateMicroUsdCentsPerCkb,
  });
  if ("ok" in value) return { ok: value.ok + ONE_WAY_CHANNEL_RESERVE_SHANNONS };
  return { refuse: value.refuse === "RATE_MISSING" ? "RATE_MISSING" : "RATE_NOT_POSITIVE" };
}

// A record is found by the hash of the code's bytes, so the reseller's store never holds a code.
export function voucherRecordId(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array) || bytes.length !== VOUCHER_BYTES) {
    throw new VoucherInputError(
      "VOUCHER_BYTES_LENGTH_INVALID",
      `a voucher record id is made from exactly ${String(VOUCHER_BYTES)} bytes`,
    );
  }
  return bytesToHex(sha256(bytes));
}

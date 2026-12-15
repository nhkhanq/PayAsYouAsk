import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { convertUsdCentsToShannons, SHANNONS_PER_CKB } from "#src/price-conversion.ts";
import { VOUCHER_BYTES, VoucherInputError } from "#src/voucher-code.ts";

// Kept on the opener's side of a one-way channel and returned to it at close (Fiber docs,
// unidirectional channels).
export const ONE_WAY_CHANNEL_RESERVE_SHANNONS = 100n * SHANNONS_PER_CKB;
// The user's node funds its channel from the transfer, and fnn refuses to build a funding
// transaction whose change is too small for a cell: a cell holds at least 61 CKB, and 62 is the
// documented allowance with fees (ckb-docs capacity.md:26, intro-to-wallets.mdx:49). The change
// stays on the user's key and comes back with the withdrawal.
export const CHANGE_CELL_ALLOWANCE_SHANNONS = 62n * SHANNONS_PER_CKB;

// What a first redemption keeps back on the user's side: the reserve in the channel and the change
// cell on the node's key. Both are the user's and come back with the withdrawal, so it is a
// deposit taken from the voucher's value, never added by the reseller: added, every voucher would
// hand out 162 CKB more than was paid for.
export const SETUP_DEPOSIT_SHANNONS =
  ONE_WAY_CHANNEL_RESERVE_SHANNONS + CHANGE_CELL_ALLOWANCE_SHANNONS;
// The smallest voucher that can open a channel: five deposits, so the deposit is at most a fifth.
export const MIN_REDEMPTION_SHANNONS = 5n * SETUP_DEPOSIT_SHANNONS;

export const VOUCHER_REDEEM_REFUSAL_CODES = [
  "VOUCHER_FORMAT_INVALID",
  "VOUCHER_CHECKSUM_INVALID",
  "VOUCHER_UNKNOWN",
  "VOUCHER_USED",
  "VOUCHER_EXPIRED",
  "ADDRESS_INVALID",
  "ADDRESS_NETWORK_MISMATCH",
  "VOUCHER_VALUE_TOO_SMALL",
] as const;
export type VoucherRedeemRefusalCode = (typeof VOUCHER_REDEEM_REFUSAL_CODES)[number];

export const REDEMPTION_AMOUNT_REFUSAL_CODES = [
  "VOUCHER_VALUE_NOT_INTEGER",
  "VOUCHER_VALUE_NOT_POSITIVE",
  "RATE_MISSING",
  "RATE_NOT_POSITIVE",
  "VOUCHER_VALUE_TOO_SMALL",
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
  if (!("ok" in value)) {
    return { refuse: value.refuse === "RATE_MISSING" ? "RATE_MISSING" : "RATE_NOT_POSITIVE" };
  }
  return value.ok < MIN_REDEMPTION_SHANNONS ? { refuse: "VOUCHER_VALUE_TOO_SMALL" } : value;
}

/** The value in US cents of the smallest voucher that redeems at a rate; none without a rate. */
export function minimumVoucherUsdCents(
  ckbRateMicroUsdCentsPerCkb: bigint | undefined,
): bigint | undefined {
  const rate = ckbRateMicroUsdCentsPerCkb;
  if (rate === undefined || rate <= 0n) return undefined;
  const microUsdCents = MIN_REDEMPTION_SHANNONS * rate;
  const perCent = SHANNONS_PER_CKB * 1_000_000n;
  return (microUsdCents + perCent - 1n) / perCent;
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

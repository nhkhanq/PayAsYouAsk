import type { VoucherRecord } from "#src/vouchers/voucher-store.ts";

export type VoucherSummary = {
  readonly issuedCount: number;
  readonly issuedValueUsdCents: bigint;
  readonly redeemedCount: number;
  readonly redeemedValueUsdCents: bigint;
  /** CKB sent on layer 1 for redeemed vouchers, the channel reserve included; credit adds none. */
  readonly redeemedAmountShannons: bigint;
  /** Claimed, sending or crediting: a transfer or a top-up is under way or waits to confirm. */
  readonly inProgressCount: number;
  readonly inProgressValueUsdCents: bigint;
  readonly unredeemedCount: number;
  readonly unredeemedValueUsdCents: bigint;
};

export function summarizeVouchers(records: Iterable<VoucherRecord>): VoucherSummary {
  let issuedCount = 0;
  let issuedValueUsdCents = 0n;
  let redeemedCount = 0;
  let redeemedValueUsdCents = 0n;
  let redeemedAmountShannons = 0n;
  let inProgressCount = 0;
  let inProgressValueUsdCents = 0n;
  let unredeemedCount = 0;
  let unredeemedValueUsdCents = 0n;
  for (const record of records) {
    issuedCount += 1;
    issuedValueUsdCents += record.valueUsdCents;
    if (record.state === "redeemed" || record.state === "credited") {
      redeemedCount += 1;
      redeemedValueUsdCents += record.valueUsdCents;
      if (record.state === "redeemed") redeemedAmountShannons += record.amountShannons;
    } else if (record.state === "issued") {
      unredeemedCount += 1;
      unredeemedValueUsdCents += record.valueUsdCents;
    } else {
      inProgressCount += 1;
      inProgressValueUsdCents += record.valueUsdCents;
    }
  }
  return {
    issuedCount,
    issuedValueUsdCents,
    redeemedCount,
    redeemedValueUsdCents,
    redeemedAmountShannons,
    inProgressCount,
    inProgressValueUsdCents,
    unredeemedCount,
    unredeemedValueUsdCents,
  };
}

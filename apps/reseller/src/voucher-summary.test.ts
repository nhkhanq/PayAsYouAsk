import { describe, expect, it } from "vitest";
import type { VoucherRecord } from "#src/voucher-store.ts";
import { summarizeVouchers } from "#src/voucher-summary.ts";

const transfer = {
  address: "ckt1qyqaddress",
  txHash: `0x${"cd".repeat(32)}`,
  signedTx: "0x0102",
};

const RECORDS: readonly VoucherRecord[] = [
  { state: "issued", valueUsdCents: 100n, issuedAtMs: 1 },
  { state: "issued", valueUsdCents: 50n, issuedAtMs: 2 },
  { state: "claimed", valueUsdCents: 200n, issuedAtMs: 3, address: transfer.address },
  { state: "sending", valueUsdCents: 300n, issuedAtMs: 4, amountShannons: 7n, ...transfer },
  {
    state: "redeemed",
    valueUsdCents: 500n,
    issuedAtMs: 5,
    amountShannons: 20_000_000_000n,
    redeemedAtMs: 6,
    ...transfer,
  },
  {
    state: "redeemed",
    valueUsdCents: 1000n,
    issuedAtMs: 7,
    amountShannons: 30_000_000_000n,
    redeemedAtMs: 8,
    ...transfer,
  },
];

describe("summarizeVouchers", () => {
  it("counts and sums issued, redeemed, in-progress and unredeemed vouchers in bigint", () => {
    expect(summarizeVouchers(RECORDS)).toEqual({
      issuedCount: 6,
      issuedValueUsdCents: 2150n,
      redeemedCount: 2,
      redeemedValueUsdCents: 1500n,
      redeemedAmountShannons: 50_000_000_000n,
      inProgressCount: 2,
      inProgressValueUsdCents: 500n,
      unredeemedCount: 2,
      unredeemedValueUsdCents: 150n,
    });
  });

  it("answers zeros, not undefined, for an empty store", () => {
    expect(summarizeVouchers([])).toEqual({
      issuedCount: 0,
      issuedValueUsdCents: 0n,
      redeemedCount: 0,
      redeemedValueUsdCents: 0n,
      redeemedAmountShannons: 0n,
      inProgressCount: 0,
      inProgressValueUsdCents: 0n,
      unredeemedCount: 0,
      unredeemedValueUsdCents: 0n,
    });
  });
});

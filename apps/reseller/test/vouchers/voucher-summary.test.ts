import { describe, expect, it } from "vitest";
import type { VoucherRecord } from "#src/vouchers/voucher-store.ts";
import { summarizeVouchers } from "#src/vouchers/voucher-summary.ts";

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

  it("counts a voucher credited as redeemed and one being credited as in progress", () => {
    const credit = {
      address: `credit:${"c3".repeat(32)}`,
      accountId: "c3".repeat(32),
      paymentHashHex: `0x${"ef".repeat(32)}`,
      invoice: "fibt1example",
      amountShannons: 9n,
    };
    const summary = summarizeVouchers([
      { state: "crediting", valueUsdCents: 300n, issuedAtMs: 1, ...credit },
      { state: "credited", valueUsdCents: 500n, issuedAtMs: 2, creditedAtMs: 3, ...credit },
    ]);
    expect(summary).toMatchObject({
      redeemedCount: 1,
      redeemedValueUsdCents: 500n,
      redeemedAmountShannons: 0n,
      inProgressCount: 1,
      inProgressValueUsdCents: 300n,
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

import { describe, expect, it } from "vitest";
import { VOUCHER_BYTES, VoucherInputError } from "#src/voucher-code.ts";
import {
  CHANGE_CELL_ALLOWANCE_SHANNONS,
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  redemptionAmountShannons,
  VOUCHER_REDEEM_REFUSAL_CODES,
  voucherRecordId,
} from "#src/voucher-redemption.ts";

const SIMULATED_RATE = 100_000n;
const BYTES = Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index);

describe("redemptionAmountShannons", () => {
  it("adds the 100 CKB reserve and the 62 CKB change cell to the value at the rate", () => {
    expect(ONE_WAY_CHANNEL_RESERVE_SHANNONS).toBe(10_000_000_000n);
    expect(CHANGE_CELL_ALLOWANCE_SHANNONS).toBe(6_200_000_000n);
    expect(
      redemptionAmountShannons({ valueUsdCents: 10n, ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE }),
    ).toEqual({ ok: 26_200_000_000n });
  });

  it("rounds the converted value up so the user is never underpaid", () => {
    // 1 cent at 0.3 cent per CKB is 3.333... CKB.
    expect(
      redemptionAmountShannons({ valueUsdCents: 1n, ckbRateMicroUsdCentsPerCkb: 300_000n }),
    ).toEqual({
      ok: 333_333_334n + ONE_WAY_CHANNEL_RESERVE_SHANNONS + CHANGE_CELL_ALLOWANCE_SHANNONS,
    });
  });

  it("refuses a missing or non-positive rate", () => {
    expect(
      redemptionAmountShannons({ valueUsdCents: 10n, ckbRateMicroUsdCentsPerCkb: undefined }),
    ).toEqual({ refuse: "RATE_MISSING" });
    expect(
      redemptionAmountShannons({ valueUsdCents: 10n, ckbRateMicroUsdCentsPerCkb: 0n }),
    ).toEqual({ refuse: "RATE_NOT_POSITIVE" });
  });

  it("refuses a value that is zero, negative or not a bigint", () => {
    const amount = (valueUsdCents: unknown) =>
      redemptionAmountShannons({
        valueUsdCents: valueUsdCents as bigint,
        ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE,
      });
    expect(amount(0n)).toEqual({ refuse: "VOUCHER_VALUE_NOT_POSITIVE" });
    expect(amount(-5n)).toEqual({ refuse: "VOUCHER_VALUE_NOT_POSITIVE" });
    expect(amount(10)).toEqual({ refuse: "VOUCHER_VALUE_NOT_INTEGER" });
  });
});

describe("voucherRecordId", () => {
  it("is the same 64 lowercase hex characters for the same bytes", () => {
    const id = voucherRecordId(BYTES);
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(voucherRecordId(Uint8Array.from(BYTES))).toBe(id);
  });

  it("differs for different bytes", () => {
    const other = Uint8Array.from(BYTES);
    other[0] = 255;
    expect(voucherRecordId(other)).not.toBe(voucherRecordId(BYTES));
  });

  it("throws a coded error for bytes of the wrong length", () => {
    expect(() => voucherRecordId(new Uint8Array(15))).toThrow(VoucherInputError);
    expect(() => voucherRecordId(new Uint8Array(17))).toThrow(
      expect.objectContaining({ code: "VOUCHER_BYTES_LENGTH_INVALID" }),
    );
  });
});

describe("VOUCHER_REDEEM_REFUSAL_CODES", () => {
  it("names each refusal of a code, a gift link or an address once", () => {
    expect([...VOUCHER_REDEEM_REFUSAL_CODES].sort()).toEqual(
      [
        "ADDRESS_INVALID",
        "ADDRESS_NETWORK_MISMATCH",
        "VOUCHER_CHECKSUM_INVALID",
        "VOUCHER_EXPIRED",
        "VOUCHER_FORMAT_INVALID",
        "VOUCHER_UNKNOWN",
        "VOUCHER_USED",
      ].sort(),
    );
    expect(new Set(VOUCHER_REDEEM_REFUSAL_CODES).size).toBe(VOUCHER_REDEEM_REFUSAL_CODES.length);
  });
});

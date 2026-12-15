import { describe, expect, it } from "vitest";
import { VOUCHER_BYTES, VoucherInputError } from "#src/voucher-code.ts";
import {
  CHANGE_CELL_ALLOWANCE_SHANNONS,
  MIN_REDEMPTION_SHANNONS,
  minimumVoucherUsdCents,
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  redemptionAmountShannons,
  SETUP_DEPOSIT_SHANNONS,
  VOUCHER_REDEEM_REFUSAL_CODES,
  voucherRecordId,
} from "#src/voucher-redemption.ts";

const SIMULATED_RATE = 100_000n;
const BYTES = Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index);

describe("redemptionAmountShannons", () => {
  it("sends the value at the rate and nothing more: the deposit comes out of it", () => {
    expect(ONE_WAY_CHANNEL_RESERVE_SHANNONS).toBe(10_000_000_000n);
    expect(CHANGE_CELL_ALLOWANCE_SHANNONS).toBe(6_200_000_000n);
    expect(SETUP_DEPOSIT_SHANNONS).toBe(16_200_000_000n);
    // 301 cents at 0.3 cent per CKB is 1003.333... CKB.
    expect(
      redemptionAmountShannons({ valueUsdCents: 200n, ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE }),
    ).toEqual({ ok: 200_000_000_000n });
  });

  it("rounds the converted value up so the user is never underpaid", () => {
    expect(
      redemptionAmountShannons({ valueUsdCents: 301n, ckbRateMicroUsdCentsPerCkb: 300_000n }),
    ).toEqual({ ok: 100_333_333_334n });
  });

  it("refuses a value below five deposits, so the deposit stays a small part of it", () => {
    expect(MIN_REDEMPTION_SHANNONS).toBe(5n * SETUP_DEPOSIT_SHANNONS);
    expect(
      redemptionAmountShannons({ valueUsdCents: 80n, ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE }),
    ).toEqual({ refuse: "VOUCHER_VALUE_TOO_SMALL" });
    expect(
      redemptionAmountShannons({ valueUsdCents: 81n, ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE }),
    ).toEqual({ ok: MIN_REDEMPTION_SHANNONS });
  });

  it("names the smallest voucher in cents at a rate, rounded up", () => {
    expect(minimumVoucherUsdCents(SIMULATED_RATE)).toBe(81n);
    expect(minimumVoucherUsdCents(300_000n)).toBe(243n);
    expect(minimumVoucherUsdCents(333_333n)).toBe(270n);
    expect(minimumVoucherUsdCents(undefined)).toBeUndefined();
    expect(minimumVoucherUsdCents(0n)).toBeUndefined();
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
        "VOUCHER_VALUE_TOO_SMALL",
      ].sort(),
    );
    expect(new Set(VOUCHER_REDEEM_REFUSAL_CODES).size).toBe(VOUCHER_REDEEM_REFUSAL_CODES.length);
  });
});

import { describe, expect, it } from "vitest";
import {
  checkCreditTopUp,
  CREDIT_HELD_BY,
  CREDIT_KEY_BYTES,
  creditAccountId,
  formatCreditKey,
  isCreditAccountId,
  parseCreditKey,
} from "#src/credit-account.ts";

const KEY_BYTES = Uint8Array.from({ length: CREDIT_KEY_BYTES }, (_, index) => index);
const KEY_TEXT = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
// sha256 of the public test key bytes 0..31, not a secret.
const TEST_KEY_ACCOUNT_ID = "630dcd2966c4336691125448bbb25b4ff412a49c732db2c8abc1b8581bd710dd";

describe("parseCreditKey", () => {
  it("parses 43 base64url characters to the 32 key bytes", () => {
    expect(KEY_TEXT).toHaveLength(43);
    expect(parseCreditKey(KEY_TEXT)).toEqual({ ok: KEY_BYTES });
  });

  it("formats the key bytes back to the same text", () => {
    expect(formatCreditKey(KEY_BYTES)).toBe(KEY_TEXT);
    const allHigh = new Uint8Array(CREDIT_KEY_BYTES).fill(255);
    expect(parseCreditKey(formatCreditKey(allHigh))).toEqual({ ok: allHigh });
  });

  it("refuses the wrong length, padding, the standard alphabet or nothing", () => {
    for (const text of [
      KEY_TEXT.slice(1),
      `${KEY_TEXT}A`,
      `${KEY_TEXT}=`,
      `${KEY_TEXT.slice(1)}+`,
      `${KEY_TEXT.slice(1)}/`,
      "",
      ` ${KEY_TEXT.slice(1)}`,
    ]) {
      expect(parseCreditKey(text)).toEqual({ refuse: "CREDIT_KEY_INVALID" });
    }
  });

  it("refuses a last character that carries bits beyond the 32 bytes", () => {
    expect(parseCreditKey(`${KEY_TEXT.slice(0, 42)}9`)).toEqual({ refuse: "CREDIT_KEY_INVALID" });
  });

  it("refuses a value that is not a string", () => {
    expect(parseCreditKey(42 as unknown as string)).toEqual({ refuse: "CREDIT_KEY_INVALID" });
  });
});

describe("creditAccountId", () => {
  it("is the sha256 of the key as 64 lowercase hex characters, the same each call", () => {
    const id = creditAccountId(KEY_BYTES);
    expect(id).toBe(TEST_KEY_ACCOUNT_ID);
    expect(creditAccountId(Uint8Array.from(KEY_BYTES))).toBe(id);
    expect(isCreditAccountId(id)).toBe(true);
  });

  it("differs for a different key", () => {
    const other = Uint8Array.from(KEY_BYTES);
    other[0] = 255;
    expect(creditAccountId(other)).not.toBe(creditAccountId(KEY_BYTES));
  });

  it("throws CREDIT_KEY_BYTES_LENGTH_INVALID for a key of the wrong size", () => {
    expect(() => creditAccountId(new Uint8Array(31))).toThrow(
      expect.objectContaining({ code: "CREDIT_KEY_BYTES_LENGTH_INVALID" }),
    );
  });
});

describe("isCreditAccountId", () => {
  it("accepts only 64 lowercase hex characters", () => {
    expect(isCreditAccountId("a".repeat(64))).toBe(true);
    expect(isCreditAccountId("A".repeat(64))).toBe(false);
    expect(isCreditAccountId("a".repeat(63))).toBe(false);
    expect(isCreditAccountId(`0x${"a".repeat(64)}`)).toBe(false);
    expect(isCreditAccountId(7)).toBe(false);
  });
});

describe("checkCreditTopUp", () => {
  const check = (balance: bigint, pending: bigint, value: bigint, cap = 1000n) =>
    checkCreditTopUp({
      balanceUsdMicros: balance,
      pendingUsdMicros: pending,
      valueUsdMicros: value,
      capUsdMicros: cap,
    });

  it("accepts a value that brings the credit exactly to the cap", () => {
    expect(check(0n, 0n, 1000n)).toEqual({ ok: 1000n });
    expect(check(300n, 200n, 500n)).toEqual({ ok: 1000n });
  });

  it("refuses CREDIT_CAP_REACHED one cent above the cap", () => {
    expect(check(0n, 0n, 1001n)).toEqual({ refuse: "CREDIT_CAP_REACHED" });
  });

  it("counts pending top-ups against the cap", () => {
    expect(check(400n, 500n, 200n)).toEqual({ refuse: "CREDIT_CAP_REACHED" });
  });

  it("refuses CREDIT_VALUE_INVALID for a value that is zero, negative or not a bigint", () => {
    expect(check(0n, 0n, 0n)).toEqual({ refuse: "CREDIT_VALUE_INVALID" });
    expect(check(0n, 0n, -5n)).toEqual({ refuse: "CREDIT_VALUE_INVALID" });
    expect(check(0n, 0n, 5 as unknown as bigint)).toEqual({ refuse: "CREDIT_VALUE_INVALID" });
  });
});

describe("CREDIT_HELD_BY", () => {
  it("names the service that holds the credit", () => {
    expect(CREDIT_HELD_BY).toBe("PayAsYouAsk");
  });
});

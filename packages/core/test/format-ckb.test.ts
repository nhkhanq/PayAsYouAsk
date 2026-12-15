import { describe, expect, it } from "vitest";
import { formatCkb, parseCkb } from "#src/format-ckb.ts";

describe("formatCkb", () => {
  it("shows whole CKB without decimals", () => {
    expect(formatCkb(1_200_000_000n)).toBe("12 CKB");
  });

  it("keeps significant decimals and drops trailing zeros", () => {
    expect(formatCkb(150_000_000n)).toBe("1.5 CKB");
    expect(formatCkb(1n)).toBe("0.00000001 CKB");
  });

  it("groups thousands", () => {
    expect(formatCkb(123_456_700_000_000n)).toBe("1,234,567 CKB");
  });

  it("shows zero", () => {
    expect(formatCkb(0n)).toBe("0 CKB");
  });

  it("refuses a negative amount", () => {
    expect(() => formatCkb(-1n)).toThrow(RangeError);
  });
});

describe("parseCkb", () => {
  it("reads whole and decimal CKB as exact shannons", () => {
    expect(parseCkb("12")).toBe(1_200_000_000n);
    expect(parseCkb(" 1.5 ")).toBe(150_000_000n);
    expect(parseCkb("0.00000001")).toBe(1n);
  });

  it.each(["", "-1", "1.123456789", "1,000", "1e3", "abc", "1."])("refuses %j", (text) => {
    expect(parseCkb(text)).toBeUndefined();
  });
});

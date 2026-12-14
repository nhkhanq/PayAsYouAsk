import { describe, expect, it } from "vitest";
import { formatCkbShort } from "#src/format-ckb-short.ts";

describe("formatCkbShort", () => {
  it("rounds down to two decimals so it never shows more than the channel holds", () => {
    expect(formatCkbShort(9_158_194_293n)).toBe("91.58 CKB");
    expect(formatCkbShort(9_999_999_999n)).toBe("99.99 CKB");
  });

  it("groups thousands and keeps whole amounts with two decimals", () => {
    expect(formatCkbShort(123_456_700_000_000n)).toBe("1,234,567.00 CKB");
    expect(formatCkbShort(0n)).toBe("0.00 CKB");
  });

  it("says less than a hundredth instead of zero for dust", () => {
    expect(formatCkbShort(999_999n)).toBe("< 0.01 CKB");
  });
});

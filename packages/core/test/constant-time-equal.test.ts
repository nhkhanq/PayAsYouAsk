import { describe, expect, it } from "vitest";
import { constantTimeEqual } from "#src/constant-time-equal.ts";

const indexPattern = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => i);

describe("constantTimeEqual", () => {
  it("accepts two arrays with the same bytes", () => {
    expect(constantTimeEqual(indexPattern(32), indexPattern(32))).toBe(true);
  });

  it("accepts two empty arrays", () => {
    expect(constantTimeEqual(new Uint8Array(0), new Uint8Array(0))).toBe(true);
  });

  it("refuses arrays that differ only in the first byte", () => {
    const changed = indexPattern(32);
    changed[0] = 0xff;
    expect(constantTimeEqual(indexPattern(32), changed)).toBe(false);
  });

  it("refuses arrays that differ only in the last byte", () => {
    const changed = indexPattern(32);
    changed[31] = 0xff;
    expect(constantTimeEqual(indexPattern(32), changed)).toBe(false);
  });

  it("refuses arrays of different lengths", () => {
    expect(constantTimeEqual(indexPattern(32), indexPattern(31))).toBe(false);
    expect(constantTimeEqual(indexPattern(31), indexPattern(32))).toBe(false);
  });
});

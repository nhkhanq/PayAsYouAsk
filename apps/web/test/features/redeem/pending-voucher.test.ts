import { describe, expect, it } from "vitest";
import { createPendingVoucher } from "#src/features/redeem/pending-voucher.ts";

describe("the pending voucher", () => {
  it("hands a code over exactly once", () => {
    const pending = createPendingVoucher();
    pending.set("PAYA-A");
    expect(pending.take()).toBe("PAYA-A");
    expect(pending.take()).toBeUndefined();
  });

  it("holds nothing until a code is set, and keeps only the latest", () => {
    const pending = createPendingVoucher();
    expect(pending.take()).toBeUndefined();
    pending.set("PAYA-A");
    pending.set("PAYA-B");
    expect(pending.take()).toBe("PAYA-B");
  });

  it("lets a reload read the code without handing it over", () => {
    const pending = createPendingVoucher();
    pending.set("PAYA-A");
    expect(pending.peek()).toBe("PAYA-A");
    expect(pending.take()).toBe("PAYA-A");
    expect(pending.peek()).toBeUndefined();
  });
});

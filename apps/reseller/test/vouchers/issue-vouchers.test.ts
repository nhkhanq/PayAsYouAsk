import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVoucherCode, VoucherInputError, voucherRecordId } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { issueVouchers } from "#src/vouchers/issue-vouchers.ts";
import { createVoucherStore } from "#src/vouchers/voucher-store.ts";

const secureRandom = (size: number): Uint8Array => new Uint8Array(randomBytes(size));

function newStore() {
  const path = join(mkdtempSync(join(tmpdir(), "reseller-issue-")), "vouchers.json");
  return { path, store: createVoucherStore({ path }) };
}

describe("issueVouchers", () => {
  it("returns distinct codes that parse, and stores only their ids with the value", async () => {
    const { path, store } = newStore();
    const result = await issueVouchers({
      count: 3,
      valueUsdCents: 50n,
      randomBytes: secureRandom,
      nowMs: 1000,
      store,
    });
    if (!("ok" in result)) throw new Error("expected vouchers");
    const codes = result.ok.map((voucher) => voucher.code);
    expect(new Set(codes).size).toBe(3);
    const text = readFileSync(path, "utf8");
    for (const code of codes) {
      const parsed = parseVoucherCode(code);
      if (!("ok" in parsed)) throw new Error("issued code does not parse");
      expect(store.get(voucherRecordId(parsed.ok))).toEqual({
        state: "issued",
        valueUsdCents: 50n,
        issuedAtMs: 1000,
      });
      expect(text).not.toContain(code);
      expect(text).not.toContain(code.replaceAll("-", ""));
    }
  });

  it.each([0, 101, 1.5])("refuses a count of %s with VOUCHER_COUNT_INVALID", async (count) => {
    const { store } = newStore();
    expect(
      await issueVouchers({
        count,
        valueUsdCents: 10n,
        randomBytes: secureRandom,
        nowMs: 1,
        store,
      }),
    ).toEqual({ refuse: "VOUCHER_COUNT_INVALID" });
  });

  it.each([0n, -1n, 10_001n])(
    "refuses a value of %s US cents with VOUCHER_VALUE_INVALID",
    async (valueUsdCents) => {
      const { store } = newStore();
      expect(
        await issueVouchers({
          count: 1,
          valueUsdCents,
          randomBytes: secureRandom,
          nowMs: 1,
          store,
        }),
      ).toEqual({ refuse: "VOUCHER_VALUE_INVALID" });
    },
  );

  it("throws a coded error for a random source of the wrong length", async () => {
    const { store } = newStore();
    await expect(
      issueVouchers({
        count: 1,
        valueUsdCents: 10n,
        randomBytes: () => new Uint8Array(8),
        nowMs: 1,
        store,
      }),
    ).rejects.toBeInstanceOf(VoucherInputError);
  });
});

import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  formatVoucherCode,
  parseVoucherCode,
  VOUCHER_BYTES,
  voucherRecordId,
} from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { GIFT_LINK_TTL_MS, makeGift, type MakeGiftResult } from "#src/vouchers/make-gift.ts";
import { createVoucherStore, type VoucherFileWriter } from "#src/vouchers/voucher-store.ts";

const NOW_MS = 1_000_000;
const ADDRESS_A = "ckt1qyqaddressa";
const TRANSFER = { amountShannons: 1n, txHash: `0x${"cd".repeat(32)}`, signedTx: "0x01" };

// The atomic writer flushes the directory, which some systems refuse; these tests are about
// the gift, not the flush.
const plainWrite: VoucherFileWriter = (path, body) => {
  writeFileSync(path, body);
  return Promise.resolve();
};

function idOf(code: string): string {
  const parsed = parseVoucherCode(code);
  if (!("ok" in parsed)) throw new Error("test code does not parse");
  return voucherRecordId(parsed.ok);
}

function mistype(code: string): string {
  return `${code.slice(0, -1)}${code.at(-1) === "0" ? "1" : "0"}`;
}

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), "reseller-gift-")), "vouchers.json");
  const store = createVoucherStore({ path, write: plainWrite });
  const issue = async (): Promise<string> => {
    const code = formatVoucherCode(new Uint8Array(randomBytes(VOUCHER_BYTES)));
    await store.add([{ id: idOf(code), valueUsdCents: 10n, issuedAtMs: 1 }]);
    return code;
  };
  const gift = (code: string, nowMs = NOW_MS): Promise<MakeGiftResult> =>
    makeGift({
      code,
      randomBytes: (size) => new Uint8Array(randomBytes(size)),
      nowMs,
      store,
    });
  return { path, store, issue, gift };
}

function giftCodeOf(result: MakeGiftResult): string {
  if (!("ok" in result)) throw new Error(`gift refused: ${result.refuse}`);
  return result.ok.giftCode;
}

describe("making a gift", () => {
  it("swaps an issued voucher for a new code bound to it, expiring after the set period", async () => {
    const { store, issue, gift } = setup();
    const code = await issue();
    const result = await gift(code);
    const giftCode = giftCodeOf(result);
    expect(giftCode).toMatch(/^PAYA(-[0-9A-Z]{4}){7}$/);
    expect(giftCode).not.toBe(code);
    expect(result).toMatchObject({
      ok: { voucherId: idOf(code).slice(0, 12), expiresAtMs: NOW_MS + GIFT_LINK_TTL_MS },
    });
    expect(store.getGift(idOf(giftCode))).toEqual({
      voucherId: idOf(code),
      createdAtMs: NOW_MS,
      expiresAtMs: NOW_MS + GIFT_LINK_TTL_MS,
    });
    expect(store.get(idOf(code))?.state).toBe("issued");
  });

  it("sets the period to seven days", () => {
    expect(GIFT_LINK_TTL_MS).toBe(604_800_000);
  });

  it("refuses a malformed code and a mistyped code each with its own code", async () => {
    const { issue, gift } = setup();
    const code = await issue();
    expect(await gift("hello")).toEqual({ refuse: "VOUCHER_FORMAT_INVALID" });
    expect(await gift(mistype(code))).toEqual({ refuse: "VOUCHER_CHECKSUM_INVALID" });
  });

  it("refuses a code this kit never issued with VOUCHER_UNKNOWN", async () => {
    const { gift } = setup();
    const unknown = formatVoucherCode(new Uint8Array(VOUCHER_BYTES));
    expect(await gift(unknown)).toEqual({ refuse: "VOUCHER_UNKNOWN" });
  });

  it("refuses a voucher being redeemed, sending or redeemed with VOUCHER_USED", async () => {
    const { store, issue, gift } = setup();
    const claimed = await issue();
    store.claim(idOf(claimed), ADDRESS_A);
    expect(await gift(claimed)).toEqual({ refuse: "VOUCHER_USED" });
    const sending = await issue();
    store.claim(idOf(sending), ADDRESS_A);
    await store.markSending(idOf(sending), TRANSFER);
    expect(await gift(sending)).toEqual({ refuse: "VOUCHER_USED" });
    await store.markRedeemed(idOf(sending), 2);
    expect(await gift(sending)).toEqual({ refuse: "VOUCHER_USED" });
  });

  it("refuses a gift code as the voucher, live or expired, with GIFT_NOT_REGIFTABLE", async () => {
    const { issue, gift } = setup();
    const giftCode = giftCodeOf(await gift(await issue()));
    expect(await gift(giftCode)).toEqual({ refuse: "GIFT_NOT_REGIFTABLE" });
    expect(await gift(giftCode, NOW_MS + GIFT_LINK_TTL_MS + 1)).toEqual({
      refuse: "GIFT_NOT_REGIFTABLE",
    });
  });

  it("refuses a second link while the first has not expired, saying when it does", async () => {
    const { store, issue, gift } = setup();
    const code = await issue();
    giftCodeOf(await gift(code));
    expect(await gift(code, NOW_MS + GIFT_LINK_TTL_MS - 1)).toEqual({
      refuse: "GIFT_ALREADY_MADE",
      expiresAtMs: NOW_MS + GIFT_LINK_TTL_MS,
    });
    expect(store.listGifts()).toHaveLength(1);
  });

  it("makes a new link once the first one expired, and the voucher is still issued", async () => {
    const { issue, gift } = setup();
    const code = await issue();
    const first = giftCodeOf(await gift(code));
    const second = giftCodeOf(await gift(code, NOW_MS + GIFT_LINK_TTL_MS));
    expect(second).not.toBe(first);
  });

  it("writes neither the voucher code nor the gift code to the file", async () => {
    const { path, issue, gift } = setup();
    const code = await issue();
    const giftCode = giftCodeOf(await gift(code));
    const text = readFileSync(path, "utf8");
    expect(text).not.toMatch(/PAYA/i);
    expect(text).not.toContain(code.slice(5));
    expect(text).not.toContain(giftCode.slice(5));
    expect(text).toContain(idOf(giftCode));
  });
});

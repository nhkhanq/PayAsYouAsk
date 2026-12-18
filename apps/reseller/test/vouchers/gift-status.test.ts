import { randomBytes } from "node:crypto";
import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { checkGifts, summarizeGifts } from "#src/vouchers/gift-status.ts";
import { GIFT_LINK_TTL_MS, makeGift } from "#src/vouchers/make-gift.ts";
import { issueVouchers } from "#src/vouchers/issue-vouchers.ts";
import { createVoucherStore } from "#src/vouchers/voucher-store.ts";

const NOW_MS = 1_000_000;
const EXPIRES_AT_MS = NOW_MS + GIFT_LINK_TTL_MS;
const TRANSFER = { amountShannons: 1n, txHash: `0x${"cd".repeat(32)}`, signedTx: "0x01" };

// The file is not what these tests are about, so nothing is written.
async function setup(count: number) {
  const store = createVoucherStore({ path: "unused", write: () => Promise.resolve() });
  const random = (size: number): Uint8Array => new Uint8Array(randomBytes(size));
  const issued = await issueVouchers({
    count,
    valueUsdCents: 200n,
    randomBytes: random,
    nowMs: NOW_MS,
    store,
  });
  if (!("ok" in issued)) throw new Error("vouchers not issued");
  const gifts: { readonly giftCode: string; readonly voucherId: string }[] = [];
  for (const voucher of issued.ok) {
    const made = await makeGift({ code: voucher.code, randomBytes: random, nowMs: NOW_MS, store });
    if (!("ok" in made)) throw new Error(`gift refused: ${made.refuse}`);
    const record = store.listGifts().at(-1);
    if (record === undefined) throw new Error("gift not stored");
    gifts.push({ giftCode: made.ok.giftCode, voucherId: record.voucherId });
  }
  return { store, gifts, voucherCodes: issued.ok.map((voucher) => voucher.code) };
}

describe("checking gift links", () => {
  it("says waiting, then expired, for a gift whose voucher is still issued", async () => {
    const { store, gifts } = await setup(1);
    const [gift] = gifts;
    if (gift === undefined) throw new Error("no gift");
    const at = (nowMs: number) => checkGifts({ codes: [gift.giftCode], store, nowMs });
    expect(at(NOW_MS)).toEqual([{ state: "waiting", expiresAtMs: EXPIRES_AT_MS }]);
    expect(at(EXPIRES_AT_MS)).toEqual([{ state: "expired", expiresAtMs: EXPIRES_AT_MS }]);
  });

  it("says redeeming while its voucher is claimed or sending, and used once it is redeemed", async () => {
    const { store, gifts } = await setup(1);
    const [gift] = gifts;
    if (gift === undefined) throw new Error("no gift");
    const state = (): string | undefined =>
      checkGifts({ codes: [gift.giftCode], store, nowMs: EXPIRES_AT_MS + 1 })[0]?.state;
    store.claim(gift.voucherId, "ckt1qyqaddress");
    expect(state()).toBe("redeeming");
    await store.markSending(gift.voucherId, TRANSFER);
    expect(state()).toBe("redeeming");
    await store.markRedeemed(gift.voucherId, NOW_MS);
    expect(state()).toBe("used");
  });

  it("answers in the order asked, and unknown for a malformed code, a voucher code or a stranger", async () => {
    const { store, gifts, voucherCodes } = await setup(2);
    const [first, second] = gifts;
    if (first === undefined || second === undefined) throw new Error("no gifts");
    const stranger = formatVoucherCode(new Uint8Array(VOUCHER_BYTES));
    const answers = checkGifts({
      codes: [second.giftCode, "PAYA-1234", voucherCodes[0] ?? "", stranger, first.giftCode],
      store,
      nowMs: NOW_MS,
    });
    expect(answers.map((answer) => answer.state)).toEqual([
      "waiting",
      "unknown",
      "unknown",
      "unknown",
      "waiting",
    ]);
    expect(answers[1]).toEqual({ state: "unknown" });
  });
});

describe("summarizing gift links", () => {
  it("counts gifts waiting, being redeemed, used and expired", async () => {
    const { store, gifts } = await setup(4);
    const [, redeeming, used] = gifts;
    if (redeeming === undefined || used === undefined) throw new Error("no gifts");
    store.claim(redeeming.voucherId, "ckt1qyqaddress");
    store.claim(used.voucherId, "ckt1qyqaddress");
    await store.markSending(used.voucherId, TRANSFER);
    await store.markRedeemed(used.voucherId, NOW_MS);
    expect(summarizeGifts(store, NOW_MS)).toEqual({
      waitingCount: 2,
      redeemingCount: 1,
      usedCount: 1,
      expiredCount: 0,
    });
    expect(summarizeGifts(store, EXPIRES_AT_MS)).toEqual({
      waitingCount: 0,
      redeemingCount: 1,
      usedCount: 1,
      expiredCount: 2,
    });
  });
});

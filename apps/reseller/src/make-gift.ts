import {
  formatVoucherCode,
  parseVoucherCode,
  VOUCHER_BYTES,
  voucherRecordId,
  type VoucherRefusalCode,
} from "@payasyouask/core";
import type { VoucherStore } from "#src/voucher-store.ts";

// Placeholder period until resellers say how long a gift should wait for its receiver; fixed by
// the kit so that every link of one kit expires alike.
export const GIFT_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type GiftRefusalCode =
  VoucherRefusalCode | "VOUCHER_UNKNOWN" | "VOUCHER_USED" | "GIFT_NOT_REGIFTABLE";

export type MadeGift = {
  /** Shown once to the giver; the store keeps only its hash. */
  readonly giftCode: string;
  readonly voucherId: string;
  readonly expiresAtMs: number;
};

export type MakeGiftResult = { readonly ok: MadeGift } | { readonly refuse: GiftRefusalCode };

export async function makeGift(input: {
  readonly code: string;
  readonly randomBytes: (size: number) => Uint8Array;
  readonly nowMs: number;
  readonly store: Pick<VoucherStore, "get" | "getGift" | "addGift">;
}): Promise<MakeGiftResult> {
  const { store, nowMs } = input;
  const parsed = parseVoucherCode(input.code);
  if ("refuse" in parsed) return { refuse: parsed.refuse };
  const voucherId = voucherRecordId(parsed.ok);
  // A gift of a gift would let an expired link be renewed without its giver.
  if (store.getGift(voucherId) !== undefined) return { refuse: "GIFT_NOT_REGIFTABLE" };
  const voucher = store.get(voucherId);
  if (voucher === undefined) return { refuse: "VOUCHER_UNKNOWN" };
  if (voucher.state !== "issued") return { refuse: "VOUCHER_USED" };
  const giftBytes = input.randomBytes(VOUCHER_BYTES);
  const expiresAtMs = nowMs + GIFT_LINK_TTL_MS;
  await store.addGift({
    id: voucherRecordId(giftBytes),
    voucherId,
    createdAtMs: nowMs,
    expiresAtMs,
  });
  return {
    ok: { giftCode: formatVoucherCode(giftBytes), voucherId: voucherId.slice(0, 12), expiresAtMs },
  };
}

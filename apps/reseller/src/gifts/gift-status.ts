import { parseVoucherCode, voucherRecordId } from "@payasyouask/core";
import type { GiftRecord, VoucherRecord, VoucherStore } from "#src/vouchers/voucher-store.ts";

/**
 * Where a gift link stands. `used` means its voucher was redeemed, by the link or by the giver's
 * own code: the kit does not record which.
 */
export type GiftState = "waiting" | "redeeming" | "used" | "expired";

export type GiftStatus =
  | { readonly state: GiftState; readonly expiresAtMs: number }
  /** Not a gift code of this kit: malformed, mistyped, a voucher code, or unknown. */
  | { readonly state: "unknown" };

export type GiftSummary = {
  readonly waitingCount: number;
  readonly redeemingCount: number;
  readonly usedCount: number;
  readonly expiredCount: number;
};

// As redeeming decides it: only a voucher still issued expires, so a redemption begun in time
// still finishes after the expiry.
function stateOf(gift: GiftRecord, voucher: VoucherRecord | undefined, nowMs: number): GiftState {
  if (voucher === undefined || voucher.state === "issued") {
    return nowMs >= gift.expiresAtMs ? "expired" : "waiting";
  }
  return voucher.state === "redeemed" || voucher.state === "credited" ? "used" : "redeeming";
}

/** Each code's state, in the order given. Reads only: nothing is claimed or changed. */
export function checkGifts(input: {
  readonly codes: readonly string[];
  readonly store: Pick<VoucherStore, "get" | "getGift">;
  readonly nowMs: number;
}): readonly GiftStatus[] {
  const { store, nowMs } = input;
  return input.codes.map((code) => {
    const parsed = parseVoucherCode(code);
    if ("refuse" in parsed) return { state: "unknown" };
    const gift = store.getGift(voucherRecordId(parsed.ok));
    if (gift === undefined) return { state: "unknown" };
    return {
      state: stateOf(gift, store.get(gift.voucherId), nowMs),
      expiresAtMs: gift.expiresAtMs,
    };
  });
}

/** Counts for the dashboard; no gift code is ever read, the store holds only their hashes. */
export function summarizeGifts(
  store: Pick<VoucherStore, "get" | "listGifts">,
  nowMs: number,
): GiftSummary {
  const counts: Record<GiftState, number> = { waiting: 0, redeeming: 0, used: 0, expired: 0 };
  for (const gift of store.listGifts()) {
    counts[stateOf(gift, store.get(gift.voucherId), nowMs)] += 1;
  }
  return {
    waitingCount: counts.waiting,
    redeemingCount: counts.redeeming,
    usedCount: counts.used,
    expiredCount: counts.expired,
  };
}

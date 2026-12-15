import { formatVoucherCode, VOUCHER_BYTES, voucherRecordId } from "@payasyouask/core";
import type { VoucherStore } from "#src/vouchers/voucher-store.ts";

// Placeholder limits until resellers' real volumes are known.
export const ISSUE_MAX_COUNT = 100;
export const VOUCHER_MIN_VALUE_USD_CENTS = 1n;
export const VOUCHER_MAX_VALUE_USD_CENTS = 10_000n;

export type IssueRefusalCode = "VOUCHER_COUNT_INVALID" | "VOUCHER_VALUE_INVALID";

export type IssuedVoucher = {
  /** Shown once to the operator; the store keeps only the id. */
  readonly code: string;
  readonly voucherId: string;
  readonly valueUsdCents: bigint;
};

export type IssueResult =
  { readonly ok: readonly IssuedVoucher[] } | { readonly refuse: IssueRefusalCode };

export async function issueVouchers(input: {
  readonly count: number;
  readonly valueUsdCents: bigint;
  readonly randomBytes: (size: number) => Uint8Array;
  readonly nowMs: number;
  readonly store: Pick<VoucherStore, "add">;
}): Promise<IssueResult> {
  const { count, valueUsdCents } = input;
  if (!Number.isSafeInteger(count) || count < 1 || count > ISSUE_MAX_COUNT) {
    return { refuse: "VOUCHER_COUNT_INVALID" };
  }
  if (
    typeof valueUsdCents !== "bigint" ||
    valueUsdCents < VOUCHER_MIN_VALUE_USD_CENTS ||
    valueUsdCents > VOUCHER_MAX_VALUE_USD_CENTS
  ) {
    return { refuse: "VOUCHER_VALUE_INVALID" };
  }
  const vouchers = Array.from({ length: count }, () => {
    const bytes = input.randomBytes(VOUCHER_BYTES);
    const code = formatVoucherCode(bytes);
    return { code, id: voucherRecordId(bytes) };
  });
  await input.store.add(vouchers.map(({ id }) => ({ id, valueUsdCents, issuedAtMs: input.nowMs })));
  return {
    ok: vouchers.map(({ code, id }) => ({ code, voucherId: id.slice(0, 12), valueUsdCents })),
  };
}

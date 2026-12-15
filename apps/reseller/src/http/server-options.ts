import type { ChannelRecycler } from "#src/channels/channel-recycler.ts";
import type { DashboardView } from "#src/dashboard/dashboard.ts";
import type { LoginThrottle, OperatorSessions } from "#src/dashboard/operator-sessions.ts";
import type { SheetState } from "#src/dashboard/voucher-sheet-page.ts";
import type { Logger } from "#src/logger.ts";
import type { RedeemCredit } from "#src/redeem/redeem-credit.ts";
import type { RedeemVoucher } from "#src/redeem/redeem-voucher.ts";
import type { GiftStatus } from "#src/vouchers/gift-status.ts";
import type { IssueResult } from "#src/vouchers/issue-vouchers.ts";
import type { MakeGiftResult } from "#src/vouchers/make-gift.ts";
import type { BatchStore } from "#src/vouchers/voucher-batches.ts";

export type ResellerServerOptions = {
  readonly logger: Logger;
  readonly redeem: RedeemVoucher;
  readonly issue: (input: { count: number; valueUsdCents: bigint }) => Promise<IssueResult>;
  /** Swaps the giver's own voucher code for a gift code; public, like redeeming. */
  readonly gift: (input: { code: string }) => Promise<MakeGiftResult>;
  /** Where each gift link stands; public, since only a holder of the link knows its code. */
  readonly giftStatus: (codes: readonly string[]) => readonly GiftStatus[];
  /**
   * The smallest value a voucher may be made with, in US cents, at the current rate: below it a
   * voucher cannot pay its own channel deposit. Without it, or with no rate, any value is made.
   */
  readonly minVoucherUsdCents?: () => bigint | undefined;
  /** Without it, `/v1/redeem-credit` does not exist. */
  readonly redeemCredit?: RedeemCredit;
  readonly operatorToken: string;
  /** Without it, no CORS headers are sent and only same-origin pages can call the kit. */
  readonly appOrigin?: string;
  readonly isRateSimulated: boolean;
  /** Read only: counts and sums, never a user's key, address or request. */
  readonly dashboard: () => DashboardView;
  /** Closes spent or idle user channels and refills float; a pass may take minutes. */
  readonly recycler: Pick<ChannelRecycler, "run" | "state">;
  /** Signed-in dashboard sessions; a fresh set when left out. */
  readonly sessions?: OperatorSessions;
  readonly loginThrottle?: LoginThrottle;
  /** Batches made from the dashboard, kept sealed to open again; none kept when left out. */
  readonly batches?: BatchStore;
  /** Where a voucher stands, for the batch list and sheets. */
  readonly voucherStateOf?: (voucherId: string) => SheetState | undefined;
};

import type { SpendingLimitRefusalCode } from "@payasyouask/core";
import type { Channel, PaymentOutcome } from "@payasyouask/fiber";

// The reseller's fee is a commission above Fiber's default cap of 5 per thousand.
export const MAX_FEE_RATE_PER_THOUSAND = 150n;

export type Receipt = {
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly paymentHash: string;
  readonly paidAtMs: number;
};

export type SpendingRefusal =
  SpendingLimitRefusalCode | "SPENDING_UNREADABLE" | "WORKSPACE_BUDGET_REACHED";

export type WaitResult = PaymentOutcome | { readonly wait: "NODE_NOT_READY" };

// A channel whose funding never confirmed holds nothing the user can spend.
export const isChannelReady = (channel: Channel): boolean =>
  channel.state.state_name === "ChannelReady";

export function channelBalanceShannons(channels: readonly Channel[]): bigint {
  return channels.filter(isChannelReady).reduce((sum, channel) => sum + channel.local_balance, 0n);
}

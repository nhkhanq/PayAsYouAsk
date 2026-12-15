import {
  isFloatLow,
  type ChannelMonitorState,
  type NodeReadStatus,
} from "#src/channels/channel-monitor.ts";
import { summarizeChannels, type ChannelSummary } from "#src/channels/channel-summary.ts";
import type { FeeTotals } from "#src/channels/fee-ledger.ts";
import type { GiftSummary } from "#src/vouchers/gift-status.ts";
import type { VoucherRecord } from "#src/vouchers/voucher-store.ts";
import { summarizeVouchers, type VoucherSummary } from "#src/vouchers/voucher-summary.ts";

export type DashboardView = {
  readonly asOfMs: number;
  readonly node: {
    readonly status: NodeReadStatus;
    readonly readAtMs: number | undefined;
    readonly errorCode: string | undefined;
  };
  readonly vouchers: VoucherSummary;
  /** Gift links made from this kit's vouchers; absent where the caller has none to count. */
  readonly gifts?: GiftSummary;
  /** True while voucher values are converted to CKB at a configured rate, not a market price. */
  readonly isRateSimulated: boolean;
  /** From the last good read; undefined until the node was read once. */
  readonly channels: ChannelSummary | undefined;
  readonly fees: FeeTotals;
  readonly lowFloatThresholdShannons: bigint;
  /** Undefined unless the latest read succeeded: an old value never says float is low or fine. */
  readonly isFloatLow: boolean | undefined;
};

export function buildDashboard(input: {
  readonly vouchers: Iterable<VoucherRecord>;
  readonly gifts?: GiftSummary;
  readonly monitor: ChannelMonitorState;
  readonly fees: FeeTotals;
  readonly servicePubkey: string;
  readonly lowFloatThresholdShannons: bigint;
  readonly isRateSimulated: boolean;
  readonly nowMs: number;
}): DashboardView {
  const { monitor } = input;
  const channels =
    monitor.channels === undefined
      ? undefined
      : summarizeChannels(monitor.channels, input.servicePubkey);
  return {
    asOfMs: input.nowMs,
    node: { status: monitor.status, readAtMs: monitor.readAtMs, errorCode: monitor.errorCode },
    vouchers: summarizeVouchers(input.vouchers),
    ...(input.gifts === undefined ? {} : { gifts: input.gifts }),
    isRateSimulated: input.isRateSimulated,
    channels,
    fees: input.fees,
    lowFloatThresholdShannons: input.lowFloatThresholdShannons,
    isFloatLow:
      monitor.status === "fresh" && channels !== undefined
        ? isFloatLow(channels.floatShannons, input.lowFloatThresholdShannons)
        : undefined,
  };
}

const amounts = (record: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      typeof value === "bigint" ? value.toString() : value,
    ]),
  );

/** The view as JSON: amounts as decimal strings, a time missing as null. */
export function dashboardJson(view: DashboardView): Record<string, unknown> {
  return {
    asOfMs: view.asOfMs,
    node: {
      status: view.node.status,
      readAtMs: view.node.readAtMs ?? null,
      errorCode: view.node.errorCode ?? null,
    },
    vouchers: amounts(view.vouchers),
    gifts: view.gifts ?? null,
    rateSimulated: view.isRateSimulated,
    channels: view.channels === undefined ? null : amounts(view.channels),
    fees: {
      todayShannons: view.fees.todayShannons.toString(),
      weekShannons: view.fees.weekShannons.toString(),
      totalShannons: view.fees.totalShannons.toString(),
      sinceMs: view.fees.sinceMs ?? null,
      feesEstimated: view.fees.isEstimated,
    },
    lowFloatThresholdShannons: view.lowFloatThresholdShannons.toString(),
    isFloatLow: view.isFloatLow ?? null,
  };
}

import type { Channel } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { ChannelMonitorState } from "#src/channels/channel-monitor.ts";
import { buildDashboard, dashboardJson } from "#src/dashboard/dashboard.ts";
import { EMPTY_FEE_LEDGER, feeTotals } from "#src/channels/fee-ledger.ts";
import {
  createScriptedChannelClient,
  RESELLER_CHANNELS,
  FAKE_SERVICE_PUBKEY,
  wireChannel,
} from "#test/fixtures/fnn-list-channels.ts";
import type { VoucherRecord } from "#src/vouchers/voucher-store.ts";

const THRESHOLD_SHANNONS = 1000n * 100_000_000n;
const NOW_MS = Date.parse("2026-12-09T12:00:00Z");

const decode = (wire: readonly Record<string, unknown>[]): Promise<readonly Channel[]> =>
  createScriptedChannelClient(() => wire).listChannels({ include_closed: true });

const serviceChannel = (localBalanceShannons: bigint) =>
  wireChannel({
    idByte: "21",
    pubkey: FAKE_SERVICE_PUBKEY,
    isAcceptor: false,
    isOneWay: false,
    state: "ChannelReady",
    localBalanceShannons,
  });

const fresh = (channels: readonly Channel[]): ChannelMonitorState => ({
  status: "fresh",
  channels,
  readAtMs: NOW_MS - 1000,
  errorCode: undefined,
});

function view(monitor: ChannelMonitorState, vouchers: readonly VoucherRecord[] = []) {
  return buildDashboard({
    vouchers,
    monitor,
    fees: feeTotals(EMPTY_FEE_LEDGER, NOW_MS),
    servicePubkey: FAKE_SERVICE_PUBKEY,
    lowFloatThresholdShannons: THRESHOLD_SHANNONS,
    isRateSimulated: true,
    nowMs: NOW_MS,
  });
}

describe("low-float alert", () => {
  it.each([
    {
      where: "one shannon below the threshold",
      floatShannons: THRESHOLD_SHANNONS - 1n,
      isLow: true,
    },
    { where: "exactly at the threshold", floatShannons: THRESHOLD_SHANNONS, isLow: true },
    {
      where: "one shannon above the threshold",
      floatShannons: THRESHOLD_SHANNONS + 1n,
      isLow: false,
    },
  ])(
    "reports float $where as low: $isLow (low when float <= threshold)",
    async ({ floatShannons, isLow }) => {
      const dashboard = view(fresh(await decode([serviceChannel(floatShannons)])));
      expect(dashboard.isFloatLow).toBe(isLow);
    },
  );

  it("fires with no ready service channel at all (float 0)", async () => {
    const dashboard = view(fresh(await decode([])));
    expect(dashboard.channels?.floatShannons).toBe(0n);
    expect(dashboard.isFloatLow).toBe(true);
  });

  it("is unknown, neither true nor false, while the node was never read", () => {
    const dashboard = view({
      status: "unknown",
      channels: undefined,
      readAtMs: undefined,
      errorCode: undefined,
    });
    expect(dashboard.isFloatLow).toBeUndefined();
    expect(dashboard.node.status).toBe("unknown");
    expect(dashboard.channels).toBeUndefined();
  });

  it("is unknown after a read that timed out, though the last good channels are still shown", async () => {
    const channels = await decode([serviceChannel(1n)]);
    const dashboard = view({ ...fresh(channels), status: "unknown", errorCode: "RPC_TIMEOUT" });
    expect(dashboard.isFloatLow).toBeUndefined();
    expect(dashboard.channels?.floatShannons).toBe(1n);
    expect(dashboard.node.readAtMs).toBe(NOW_MS - 1000);
  });
});

describe("dashboard numbers", () => {
  it("match the node's list_channels and the kit's voucher records", async () => {
    const vouchers: VoucherRecord[] = [
      { state: "issued", valueUsdCents: 100n, issuedAtMs: 1 },
      {
        state: "redeemed",
        valueUsdCents: 500n,
        issuedAtMs: 2,
        address: "ckt1qyqaddress",
        amountShannons: 20_000_000_000n,
        txHash: `0x${"cd".repeat(32)}`,
        signedTx: "0x0102",
        redeemedAtMs: 3,
      },
    ];
    const json = dashboardJson(view(fresh(await decode(RESELLER_CHANNELS.channels)), vouchers));
    expect(json).toMatchObject({
      node: { status: "fresh", readAtMs: NOW_MS - 1000, errorCode: null },
      vouchers: { issuedCount: 2, redeemedCount: 1, redeemedValueUsdCents: "500" },
      channels: {
        userChannelsOpenCount: 2,
        takingsLockedShannons: "1500000000",
        floatShannons: "220000000000",
      },
      fees: { totalShannons: "0", feesEstimated: true, sinceMs: null },
      lowFloatThresholdShannons: "100000000000",
      rateSimulated: true,
      isFloatLow: false,
    });
    expect(JSON.stringify(json)).not.toContain("ckt1");
  });
});

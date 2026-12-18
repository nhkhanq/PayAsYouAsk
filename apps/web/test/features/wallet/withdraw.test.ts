import type { PollOutcome } from "@payasyouask/core";
import type { Channel, ChannelStateName, NodeSnapshot, UserChannelOps } from "@payasyouask/fiber";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  channelsToWithdraw,
  describeWithdrawal,
  resumeWithdrawal,
  withdrawChannel,
} from "#src/features/wallet/withdraw.ts";

const CHANNEL_ID = `0x${"22".repeat(32)}`;
const CLOSING_TX = `0x${"e3".repeat(32)}`;
const CLOSE_SCRIPT = {
  code_hash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
  hash_type: "type",
  args: "0xf949a9cc83edefcd580eb3f0f3bae187c4d008db",
} as const;

function channel(
  stateName: ChannelStateName,
  overrides: Partial<Channel> = {},
  stateFlags: readonly string[] = [],
): Channel {
  return {
    channel_id: CHANNEL_ID,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: `02${"aa".repeat(32)}`,
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: stateFlags },
    local_balance: 39_670_000_000n,
    offered_tlc_balance: 0n,
    remote_balance: 0n,
    received_tlc_balance: 0n,
    pending_tlcs: [],
    latest_commitment_transaction_hash: undefined,
    created_at: 0n,
    enabled: true,
    tlc_expiry_delta: 0n,
    tlc_fee_proportional_millionths: 0n,
    shutdown_transaction_hash: undefined,
    failure_detail: undefined,
    ...overrides,
  };
}

const ready = (channels: readonly Channel[]): NodeSnapshot => ({ phase: "ready", channels });

function closeOps(
  outcome: PollOutcome<Channel | undefined>,
  listed: readonly Channel[] = [channel("ChannelReady")],
) {
  const calls: string[] = [];
  const ops: Pick<UserChannelOps, "closeChannel" | "waitForClose" | "listChannels"> = {
    listChannels: () => Promise.resolve(listed),
    closeChannel: (input) => {
      calls.push(`closeChannel ${input.channelId}`);
      return Promise.resolve(outcome);
    },
    waitForClose: () => {
      calls.push("waitForClose");
      return Promise.resolve(outcome);
    },
  };
  return { ops, calls };
}

describe("channelsToWithdraw", () => {
  it("keeps only ready channels this node opened", () => {
    const mine = channel("ChannelReady");
    const accepted = channel("ChannelReady", { channel_id: "0x01", is_acceptor: true });
    const opening = channel("AwaitingChannelReady", { channel_id: "0x02" });
    const closed = channel("Closed", { channel_id: "0x03" });
    expect(channelsToWithdraw([mine, accepted, opening, closed])).toEqual([mine]);
  });
});

describe("withdrawChannel", () => {
  it("refuses WITHDRAW_NO_CHANNEL when the fresh listing has no ready channel", async () => {
    const listed = [channel("Closed"), channel("ChannelReady", { is_acceptor: true })];
    const { ops, calls } = closeOps({ outcome: "timeout", lastObserved: undefined }, listed);
    const snapshot = ready([channel("ChannelReady")]);
    expect(await withdrawChannel({ ops, snapshot, closeScript: CLOSE_SCRIPT })).toEqual({
      refuse: "WITHDRAW_NO_CHANNEL",
    });
    expect(calls).toEqual([]);
  });

  it("closes a JoyID-funded bidirectional channel this node opened", async () => {
    const funded = channel("ChannelReady", { is_one_way: false, is_acceptor: false });
    const { ops, calls } = closeOps({ outcome: "timeout", lastObserved: undefined }, [funded]);
    await withdrawChannel({ ops, snapshot: ready([]), closeScript: CLOSE_SCRIPT });
    expect(calls).toEqual([`closeChannel ${CHANNEL_ID}`]);
  });

  it("closes a channel opened after start, read fresh rather than from the snapshot", async () => {
    const older = channel("ChannelReady", { channel_id: "0x01", created_at: 1n });
    const newer = channel("ChannelReady", { created_at: 2n });
    const { ops, calls } = closeOps({ outcome: "timeout", lastObserved: undefined }, [
      newer,
      older,
    ]);
    const result = await withdrawChannel({ ops, snapshot: ready([]), closeScript: CLOSE_SCRIPT });
    expect(result).toEqual({ outcome: "timeout", channelId: CHANNEL_ID });
    expect(calls).toEqual([`closeChannel ${CHANNEL_ID}`]);
  });

  it.each(["confirming", "not-confirmed"] as const)(
    "refuses WITHDRAW_PAYMENT_IN_FLIGHT while a payment is %s",
    async (state) => {
      const { ops, calls } = closeOps({ outcome: "timeout", lastObserved: undefined });
      const snapshot: NodeSnapshot = {
        phase: "ready",
        channels: [channel("ChannelReady")],
        payment: { paymentHash: `0x${"aa".repeat(32)}`, state },
      };
      const result = await withdrawChannel({
        ops,
        snapshot,
        closeScript: CLOSE_SCRIPT,
      });
      expect(result).toEqual({ refuse: "WITHDRAW_PAYMENT_IN_FLIGHT" });
      expect(calls).toEqual([]);
    },
  );

  it("shows the closing transaction once the close is cooperative", async () => {
    const closed = channel("Closed", { shutdown_transaction_hash: CLOSING_TX }, ["COOPERATIVE"]);
    const { ops, calls } = closeOps({ outcome: "reached", lastObserved: closed });
    const result = await withdrawChannel({
      ops,
      snapshot: ready([channel("ChannelReady")]),
      closeScript: CLOSE_SCRIPT,
    });
    expect(result).toEqual({
      outcome: "reached",
      channelId: CHANNEL_ID,
      closingTxHash: CLOSING_TX,
    });
    expect(calls).toEqual([`closeChannel ${CHANNEL_ID}`]);
  });
});

describe("describeWithdrawal", () => {
  it("never claims a transaction paid the address after a forced close", () => {
    const forced = channel("Closed", { shutdown_transaction_hash: CLOSING_TX }, [
      "UNCOOPERATIVE_REMOTE",
    ]);
    expect(describeWithdrawal({ outcome: "failed", lastObserved: forced }, CHANNEL_ID)).toEqual({
      outcome: "failed",
      channelId: CHANNEL_ID,
    });
  });

  it("reports a cooperative close without its transaction hash as not confirmed yet", () => {
    const closed = channel("Closed", {}, ["COOPERATIVE"]);
    expect(describeWithdrawal({ outcome: "reached", lastObserved: closed }, CHANNEL_ID)).toEqual({
      outcome: "timeout",
      channelId: CHANNEL_ID,
    });
  });

  it("reports a timeout as timeout, with no transaction", () => {
    const shuttingDown = channel("ShuttingDown");
    expect(
      describeWithdrawal({ outcome: "timeout", lastObserved: shuttingDown }, CHANNEL_ID),
    ).toEqual({ outcome: "timeout", channelId: CHANNEL_ID });
  });
});

describe("resumeWithdrawal", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls the close again and never asks for a second close", async () => {
    const { ops, calls } = closeOps({ outcome: "timeout", lastObserved: undefined });
    const result = await resumeWithdrawal({ ops, channelId: CHANNEL_ID, delayMs: 0 });
    expect(result).toEqual({ outcome: "timeout", channelId: CHANNEL_ID });
    expect(calls).toEqual(["waitForClose"]);
  });

  it("waits before polling again, so a Closed listing with no hash is spaced", async () => {
    vi.useFakeTimers();
    const closed = channel("Closed", {}, ["COOPERATIVE"]);
    const { ops, calls } = closeOps({ outcome: "reached", lastObserved: closed });
    const resumed = resumeWithdrawal({ ops, channelId: CHANNEL_ID, delayMs: 3000 });
    await vi.advanceTimersByTimeAsync(2999);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await resumed).toEqual({ outcome: "timeout", channelId: CHANNEL_ID });
    expect(calls).toEqual(["waitForClose"]);
  });
});

import { ccc } from "@ckb-ccc/core";
import type { Channel, ChannelStateName } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import { onChainTxState, sweepOnChain, type SweepPort } from "#src/features/wallet/sweep.ts";

const TX_HASH = `0x${"5e".repeat(32)}`;
const TO = {
  code_hash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
  hash_type: "type",
  args: "0xf949a9cc83edefcd580eb3f0f3bae187c4d008db",
} as const;
const INTERVALS = { pollIntervalMs: 1, timeoutMs: 30 };
const noSetup = (): Promise<SetupRecord | undefined> => Promise.resolve(undefined);
const SETUP: SetupRecord = {
  step: "channel",
  txHash: `0x${"ab".repeat(32)}`,
  amountShannons: 15_000_000_000n,
  reserveShannons: 10_000_000_000n,
  valueUsdCents: 100n,
  isRateSimulated: true,
  resellerPubkey: `02${"aa".repeat(32)}`,
  resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
  priorChannelIds: [],
  startedAtMs: 1,
};

function fakePort(overrides: Partial<SweepPort> = {}) {
  const calls: string[] = [];
  const port: SweepPort = {
    onChainShannons: () => Promise.resolve(50_000_000_000n),
    signSweep: () => {
      calls.push("sign");
      return Promise.resolve({ txHash: TX_HASH, signedTx: "0x00" });
    },
    broadcast: () => {
      calls.push("broadcast");
      return Promise.resolve(TX_HASH);
    },
    readStatus: () => Promise.resolve("committed"),
    ...overrides,
  };
  return { port, calls };
}

function channelIn(stateName: ChannelStateName): Channel {
  return {
    channel_id: `0x${"22".repeat(32)}`,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: `02${"aa".repeat(32)}`,
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: [] },
    local_balance: 0n,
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
  };
}

describe("onChainTxState", () => {
  it("reaches committed, fails rejected, and waits on everything else", () => {
    expect(onChainTxState("committed")).toBe("reached");
    expect(onChainTxState("rejected")).toBe("failed");
    for (const status of ["sent", "pending", "proposed", "unknown", undefined]) {
      expect(onChainTxState(status)).toBe("pending");
    }
  });
});

describe("sweepOnChain", () => {
  it("sends once and reports the committed transaction", async () => {
    const { port, calls } = fakePort();
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toMatchObject({ outcome: "reached", txHash: TX_HASH });
    expect(calls).toEqual(["sign", "broadcast"]);
  });

  it("refuses SWEEP_NOTHING_TO_SEND when the keys hold nothing", async () => {
    const { port, calls } = fakePort({ onChainShannons: () => Promise.resolve(0n) });
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toEqual({ refuse: "SWEEP_NOTHING_TO_SEND" });
    expect(calls).toEqual([]);
  });

  it("refuses SWEEP_TOO_SMALL when CCC finds too little capacity", async () => {
    const { port, calls } = fakePort({
      signSweep: () => Promise.reject(new ccc.ErrorTransactionInsufficientCapacity(100n)),
    });
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toEqual({ refuse: "SWEEP_TOO_SMALL" });
    expect(calls).toEqual([]);
  });

  it.each<[string, SetupRecord]>([
    ["a voucher setup", { ...SETUP, openAskedAtMs: 2 }],
    ["a stopped voucher setup", { ...SETUP, openAskedAtMs: 2, isDiscarded: true }],
  ])(
    "refuses SWEEP_SETUP_OPENING while %s has asked for a channel no listing shows yet",
    async (_case, setup) => {
      let balanceReads = 0;
      const { port, calls } = fakePort({
        onChainShannons: () => {
          balanceReads += 1;
          return Promise.resolve(1n);
        },
      });
      const result = await sweepOnChain({
        port,
        to: TO,
        channels: [],
        loadSetup: () => Promise.resolve(setup),
        intervals: INTERVALS,
      });
      expect(result).toEqual({ refuse: "SWEEP_SETUP_OPENING" });
      expect(calls).toEqual([]);
      expect(balanceReads).toBe(0);
    },
  );

  it.each<[string, SetupRecord]>([
    ["before the open is asked", SETUP],
    [
      "once the channel is listed",
      { ...SETUP, openAskedAtMs: 2, channelId: `0x${"cd".repeat(32)}` },
    ],
    ["once the setup is ready", { ...SETUP, step: "ready", channelId: `0x${"cd".repeat(32)}` }],
  ])("sends %s", async (_case, setup) => {
    const { port, calls } = fakePort();
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      loadSetup: () => Promise.resolve(setup),
      intervals: INTERVALS,
    });
    expect(result).toMatchObject({ outcome: "reached", txHash: TX_HASH });
    expect(calls).toEqual(["sign", "broadcast"]);
  });

  it.each([
    "NegotiatingFunding",
    "CollaboratingFundingTx",
    "SigningCommitment",
    "AwaitingTxSignatures",
    "AwaitingChannelReady",
  ] as const)("refuses SWEEP_CHANNEL_OPENING and builds nothing while %s", async (state) => {
    let balanceReads = 0;
    const { port, calls } = fakePort({
      onChainShannons: () => {
        balanceReads += 1;
        return Promise.resolve(1n);
      },
    });
    const channels = [channelIn("Closed"), channelIn(state)];
    const result = await sweepOnChain({
      port,
      to: TO,
      channels,
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toEqual({ refuse: "SWEEP_CHANNEL_OPENING" });
    expect(calls).toEqual([]);
    expect(balanceReads).toBe(0);
  });

  it("refuses SWEEP_CHANNEL_OPENING when the channels are unknown", async () => {
    const { port, calls } = fakePort();
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: undefined,
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toEqual({ refuse: "SWEEP_CHANNEL_OPENING" });
    expect(calls).toEqual([]);
  });

  it("polls the same hash after a lost send reply, and never sends again", async () => {
    let reads = 0;
    const { port, calls } = fakePort({
      broadcast: () => {
        calls.push("broadcast");
        return Promise.reject(new TypeError("Failed to fetch"));
      },
      readStatus: () => Promise.resolve(++reads > 2 ? "committed" : undefined),
    });
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toMatchObject({ outcome: "reached", txHash: TX_HASH });
    expect(calls).toEqual(["sign", "broadcast"]);
  });

  it("reports timeout, neither sent nor failed, when the send is lost and never seen", async () => {
    const { port } = fakePort({
      broadcast: () => Promise.reject(new TypeError("Failed to fetch")),
      readStatus: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toEqual({ outcome: "timeout", lastObserved: undefined, txHash: TX_HASH });
  });

  it("reports a rejected transaction as failed", async () => {
    const { port } = fakePort({ readStatus: () => Promise.resolve("rejected") });
    const result = await sweepOnChain({
      port,
      to: TO,
      channels: [],
      intervals: INTERVALS,
      loadSetup: noSetup,
    });
    expect(result).toMatchObject({ outcome: "failed", txHash: TX_HASH });
  });
});

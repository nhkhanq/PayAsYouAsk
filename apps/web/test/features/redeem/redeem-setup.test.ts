import {
  formatVoucherCode,
  SHANNONS_PER_CKB,
  VOUCHER_BYTES,
  type PollOutcome,
} from "@payasyouask/core";
import type { Channel, ChannelStateName, OpenResult, StoredNode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import {
  createRedeemSetup,
  type RedeemSetup,
  type RedeemSetupPorts,
} from "#src/features/redeem/redeem-setup.ts";
import {
  FUNDING_FEE_HEADROOM_SHANNONS,
  mergeView,
  shownBalance,
  withdrawalOf,
  type SetupState,
} from "#src/features/redeem/setup-state.ts";
import type { ResellerNodeRefusalCode } from "#src/shared/api/reseller-node.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import type { RedeemVoucherResult } from "#src/shared/api/reseller-client.ts";
import { removeNode, type DatabaseFactory } from "#src/features/wallet/clear-data.ts";
import { restoreNodeKeys } from "#src/features/wallet/restore-keys.ts";
import { sweepOnChain } from "#src/features/wallet/sweep.ts";

const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index));
const PUBKEY = `02${"aa".repeat(32)}`;
const NODE_ADDRESS = "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer";
const USER_ADDRESS = "ckt1qyqexample";
const TX_HASH = `0x${"ab".repeat(32)}`;
const CHANNEL_ID = `0x${"cd".repeat(32)}`;
const OLD_CHANNEL_ID = `0x${"ef".repeat(32)}`;
const CLOSE_TX_HASH = `0x${"c1".repeat(32)}`;
const SEND_TX_HASH = `0x${"5e".repeat(32)}`;
const SIGNED_TX = "0x5e5e";
const FUNDING_TX_HASH = `0x${"f0".repeat(32)}`;
const TO_LOCK = {
  code_hash: `0x${"1c".repeat(32)}`,
  hash_type: "type",
  args: `0x${"11".repeat(20)}`,
} as const;
const NODE_LOCK = { code_hash: `0x${"9b".repeat(32)}`, hash_type: "type", args: "0x01" } as const;
// 50 CKB of value, the 100 CKB reserve and the 62 CKB change cell.
const AMOUNT_SHANNONS = 212n * SHANNONS_PER_CKB;
const BALANCE_SHANNONS = 149n * SHANNONS_PER_CKB;
const READY: NodeStatus = { phase: "ready", channels: [] };

const TRANSFER = {
  txHash: TX_HASH,
  amountShannons: AMOUNT_SHANNONS,
  reserveShannons: 100n * SHANNONS_PER_CKB,
  valueUsdCents: 100n,
  isRateSimulated: true,
};

const RECORD: SetupRecord = {
  step: "transfer",
  txHash: TX_HASH,
  amountShannons: AMOUNT_SHANNONS,
  reserveShannons: 100n * SHANNONS_PER_CKB,
  valueUsdCents: 100n,
  isRateSimulated: true,
  resellerPubkey: PUBKEY,
  resellerAddress: NODE_ADDRESS,
  startedAtMs: 1000,
};

function channel(
  id: string,
  stateName: ChannelStateName,
  overrides: Partial<Channel> = {},
): Channel {
  return {
    channel_id: id,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: PUBKEY,
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: [] },
    local_balance: BALANCE_SHANNONS,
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

const opened = (outcome: "reached" | "failed", seen = channel(CHANNEL_ID, "ChannelReady")) =>
  ({ outcome, lastObserved: seen, temporaryChannelId: "0xtemp" }) satisfies OpenResult;

const closed = (outcome: "reached" | "timeout"): PollOutcome<Channel | undefined> => ({
  outcome,
  lastObserved: channel(OLD_CHANNEL_ID, outcome === "reached" ? "Closed" : "ShuttingDown", {
    ...(outcome === "reached" ? { shutdown_transaction_hash: CLOSE_TX_HASH } : {}),
  }),
});

type Fakes = {
  readonly status?: NodeStatus;
  readonly record?: SetupRecord;
  readonly redeem?: RedeemVoucherResult;
  readonly resellerRefuse?: ResellerNodeRefusalCode;
  readonly txStatuses?: readonly (string | undefined)[];
  readonly onChainShannons?: bigint;
  /** Answered in turn instead of `onChainShannons`, then the last one again. */
  readonly onChainSequence?: readonly bigint[];
  readonly close?: PollOutcome<Channel | undefined> | Error;
  readonly listings?: readonly (readonly Channel[] | Error)[];
  readonly open?: OpenResult | Error;
  readonly hasNoKeys?: boolean;
  readonly openSettleMs?: number;
  readonly transferSettleMs?: number;
  /** The first save of this step waits until `releaseSave` is called. */
  readonly holdSaveOf?: SetupRecord["step"];
  readonly broadcastError?: Error;
};

// Each sequence answers its items in turn, then keeps answering the last one.
function sequence<T>(items: readonly T[], fallback: T): () => T {
  let index = 0;
  return () => {
    const item = index < items.length ? items[index] : items.at(-1);
    index += 1;
    return item === undefined ? fallback : item;
  };
}

function fakePorts(fakes: Fakes = {}) {
  const calls: string[] = [];
  const saved: SetupRecord[] = [];
  const opens: { fundingShannons: bigint }[] = [];
  const sends: { to: unknown; amountShannons: bigint }[] = [];
  const broadcasts: string[] = [];
  const closes: { channelId: string; closeScript: unknown }[] = [];
  const nextOnChain = sequence(
    fakes.onChainSequence ?? [],
    fakes.onChainShannons ?? AMOUNT_SHANNONS,
  );
  const remembered: unknown[] = [];
  let status = fakes.status ?? READY;
  let now = 5000;
  let txStatusOverride: { readonly status: string | undefined } | undefined;
  let record = fakes.record;
  const listeners = new Set<() => void>();
  const txReads: string[] = [];
  let releaseSave: () => void = () => undefined;
  let isSaveHeld = fakes.holdSaveOf !== undefined;
  const stored: StoredNode = {
    keys: { nodeKey: new Uint8Array(32).fill(1), ckbKey: new Uint8Array(32).fill(2) },
    databasePrefix: "payasyouask:testnet:one",
    knownChannels: [],
  };
  const nextTxStatus = sequence(fakes.txStatuses ?? ["committed"], undefined);
  const nextListing = sequence<readonly Channel[] | Error>(fakes.listings ?? [[]], []);
  const ports: RedeemSetupPorts = {
    reseller: () =>
      fakes.resellerRefuse === undefined
        ? {
            ok: {
              node: { pubkey: PUBKEY, address: NODE_ADDRESS },
              redeem: (input) => {
                calls.push("redeem");
                expect(input).toEqual({ code: CODE, address: USER_ADDRESS });
                return Promise.resolve(fakes.redeem ?? { confirmed: TRANSFER });
              },
            },
          }
        : { refuse: fakes.resellerRefuse },
    node: {
      getStatus: () => status,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    channelOps: () => ({
      listChannels: (params) => {
        calls.push("listChannels");
        expect(params?.pubkey).toBe(PUBKEY);
        const listing = nextListing();
        return listing instanceof Error ? Promise.reject(listing) : Promise.resolve(listing);
      },
      openOneWayChannel: (input) => {
        calls.push("openOneWayChannel");
        opens.push({ fundingShannons: input.fundingShannons });
        expect(input.resellerPubkey).toBe(PUBKEY);
        expect(input.resellerAddress).toBe(NODE_ADDRESS);
        const open = fakes.open ?? opened("reached");
        return open instanceof Error ? Promise.reject(open) : Promise.resolve(open);
      },
      closeChannel: (input) => {
        calls.push("closeChannel");
        closes.push({ channelId: input.channelId, closeScript: input.closeScript });
        const close = fakes.close ?? closed("reached");
        return close instanceof Error ? Promise.reject(close) : Promise.resolve(close);
      },
      waitForClose: (channelId) => {
        calls.push(`waitForClose:${channelId}`);
        const close = fakes.close ?? closed("reached");
        return close instanceof Error ? Promise.reject(close) : Promise.resolve(close);
      },
    }),
    rememberChannel: (known) => {
      calls.push("rememberChannel");
      remembered.push(known);
      return Promise.resolve();
    },
    store: {
      load: () => Promise.resolve(fakes.hasNoKeys === true ? undefined : stored),
      loadSetup: () => Promise.resolve(record),
      saveSetup: (next) => {
        calls.push(`saveSetup:${next.step}`);
        saved.push(next);
        record = next;
        if (!isSaveHeld || next.step !== fakes.holdSaveOf) return Promise.resolve();
        isSaveHeld = false;
        return new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
      },
      clearSetup: () => {
        calls.push("clearSetup");
        record = undefined;
        return Promise.resolve();
      },
    },
    chain: {
      address: () => {
        calls.push("address");
        return Promise.resolve(USER_ADDRESS);
      },
      onChainShannons: () => {
        calls.push("onChainShannons");
        return Promise.resolve(nextOnChain());
      },
      lockScript: () => Promise.resolve(NODE_LOCK),
      signSend: (_ckbKey, to, amountShannons) => {
        calls.push("signSend");
        sends.push({ to, amountShannons });
        return Promise.resolve({ txHash: SEND_TX_HASH, signedTx: SIGNED_TX });
      },
      broadcast: (signedTx) => {
        calls.push("broadcast");
        broadcasts.push(signedTx);
        return fakes.broadcastError === undefined
          ? Promise.resolve()
          : Promise.reject(fakes.broadcastError);
      },
      readTxStatus: (txHash) => {
        calls.push("readTxStatus");
        txReads.push(txHash);
        const next = nextTxStatus();
        return Promise.resolve(txStatusOverride === undefined ? next : txStatusOverride.status);
      },
    },
    intervals: {
      pollIntervalMs: 1,
      transferTimeoutMs: 0,
      fundsTimeoutMs: 0,
      channelTimeoutMs: 0,
      resumeDelayMs: 0,
      openSettleMs: fakes.openSettleMs ?? 60_000,
      transferSettleMs: fakes.transferSettleMs ?? 60_000,
    },
    nowMs: () => now,
  };
  return {
    ports,
    calls,
    saved,
    opens,
    sends,
    broadcasts,
    closes,
    remembered,
    txReads,
    releaseSave: () => {
      releaseSave();
    },
    savedRecord: () => record,
    setNow(ms: number) {
      now = ms;
    },
    setTxStatus(next: string | undefined) {
      txStatusOverride = { status: next };
    },
    setStatus(next: NodeStatus) {
      status = next;
      for (const listener of listeners) listener();
    },
  };
}

function recordStates(setup: RedeemSetup): SetupState[] {
  const states: SetupState[] = [];
  setup.subscribe(() => states.push(setup.getState()));
  return states;
}

function stateWhen(setup: RedeemSetup, isWanted: (state: SetupState) => boolean): Promise<void> {
  return new Promise((resolve) => {
    if (isWanted(setup.getState())) {
      resolve();
      return;
    }
    const unsubscribe = setup.subscribe(() => {
      if (!isWanted(setup.getState())) return;
      unsubscribe();
      resolve();
    });
  });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("starting a redemption", () => {
  it.each([
    ["junk", "hello", "VOUCHER_FORMAT_INVALID"],
    [
      "a mistyped code",
      `${CODE.slice(0, -1)}${CODE.endsWith("0") ? "1" : "0"}`,
      "VOUCHER_CHECKSUM_INVALID",
    ],
  ])("refuses %s before any request", async (_case, code, refusal) => {
    const { ports, calls } = fakePorts();
    const setup = createRedeemSetup(ports);
    await setup.start(code);
    expect(setup.getState()).toMatchObject({ kind: "refused", step: "code", code: refusal });
    expect(calls).toEqual([]);
  });

  it("refuses while another setup is saved and not ready, sending nothing", async () => {
    const { ports, calls } = fakePorts({ record: RECORD });
    const setup = createRedeemSetup(ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ kind: "refused", code: "SETUP_IN_PROGRESS" });
    // Only the background check of the saved setup reads anything; nothing is sent.
    for (const call of ["address", "redeem", "openOneWayChannel"]) {
      expect(calls).not.toContain(call);
    }
    setup.stop();
  });

  it.each<[string, Fakes, string]>([
    [
      "a browser that cannot run the node",
      { status: { unsupported: "PAGE_NOT_ISOLATED" } },
      "SETUP_NODE_UNSUPPORTED",
    ],
    ["a stopped node", { status: { stopped: "NODE_STOPPED" } }, "SETUP_NODE_STOPPED"],
    [
      "no reseller configured",
      { resellerRefuse: "RESELLER_NOT_CONFIGURED" },
      "RESELLER_NOT_CONFIGURED",
    ],
    [
      "a malformed reseller key",
      { resellerRefuse: "RESELLER_PUBKEY_INVALID" },
      "RESELLER_PUBKEY_INVALID",
    ],
  ])("refuses with %s, sending nothing", async (_case, fakes, refusal) => {
    const { ports, calls } = fakePorts(fakes);
    const setup = createRedeemSetup(ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ kind: "refused", step: "code", code: refusal });
    expect(calls).toEqual([]);
  });

  it("waits for the node to be ready before reading the address, and a paused tab only waits", async () => {
    const fake = fakePorts({ status: { phase: "starting", channels: [] } });
    const setup = createRedeemSetup(fake.ports);
    const run = setup.start(CODE);
    await tick();
    expect(setup.getState()).toMatchObject({
      kind: "working",
      step: "code",
      isWaitingForNode: true,
    });
    fake.setStatus({ phase: "paused", channels: [] });
    await tick();
    expect(setup.getState()).toMatchObject({ kind: "working", isWaitingForNode: true });
    expect(fake.calls).toEqual([]);
    fake.setStatus(READY);
    await run;
    expect(fake.calls.slice(0, 3)).toEqual(["address", "listChannels", "redeem"]);
    expect(setup.getState().kind).toBe("ready");
  });

  it("saves the channel step with the transfer before it opens the channel", async () => {
    const fake = fakePorts();
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE.toLowerCase());
    expect(fake.saved[0]).toEqual({
      ...RECORD,
      step: "channel",
      priorChannelIds: [],
      startedAtMs: 5000,
    });
    expect(fake.calls.indexOf("saveSetup:channel")).toBeLessThan(
      fake.calls.indexOf("openOneWayChannel"),
    );
  });

  it.each([
    "VOUCHER_USED",
    "VOUCHER_UNKNOWN",
    "VOUCHER_EXPIRED",
    "ADDRESS_INVALID",
    "ADDRESS_NETWORK_MISMATCH",
  ] as const)("shows the reseller's refusal %s and saves nothing", async (refusal) => {
    const fake = fakePorts({ redeem: { refuse: refusal } });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toEqual({
      kind: "refused",
      step: "code",
      code: refusal,
      next: "form",
      canDiscard: false,
    });
    expect(fake.saved).toEqual([]);
  });

  it.each(["RATE_UNAVAILABLE", "TRANSFER_UNAVAILABLE", "RESELLER_UNAVAILABLE"] as const)(
    "lets the code be entered again after %s, saving nothing",
    async (code) => {
      const fake = fakePorts({ redeem: { unavailable: code } });
      const setup = createRedeemSetup(fake.ports);
      await setup.start(CODE);
      expect(setup.getState()).toEqual({
        kind: "refused",
        step: "code",
        code,
        next: "form",
        canDiscard: false,
      });
      expect(fake.saved).toEqual([]);
    },
  );

  it("shows a transfer the kit reports dropped as rejected, saving nothing", async () => {
    const fake = fakePorts({ redeem: { unconfirmed: TRANSFER, isRejected: true } });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ kind: "refused", code: "TRANSFER_REJECTED" });
    expect(fake.saved).toEqual([]);
  });
});

describe("the transfer step", () => {
  it("saves the transfer step, polls the transaction and moves on once committed", async () => {
    const fake = fakePorts({
      redeem: { unconfirmed: TRANSFER, isRejected: false },
      txStatuses: ["pending", "committed"],
    });
    const setup = createRedeemSetup(fake.ports);
    const states = recordStates(setup);
    await setup.start(CODE);
    expect(fake.saved.map((saved) => saved.step)).toEqual([
      "transfer",
      "channel",
      "channel",
      "ready",
    ]);
    expect(states).toContainEqual({
      kind: "unknown",
      step: "transfer",
      transfer: { amountShannons: AMOUNT_SHANNONS, isRateSimulated: true },
    });
    expect(fake.calls.filter((call) => call === "redeem")).toHaveLength(1);
    expect(fake.calls.filter((call) => call === "readTxStatus")).toHaveLength(2);
    expect(setup.getState().kind).toBe("ready");
  });

  it("shows a rejected transfer and offers to drop it", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: ["rejected"] });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      step: "transfer",
      code: "TRANSFER_REJECTED",
      next: "none",
      canDiscard: true,
    });
    await tick();
    // The chain says rejected: nothing left the kit, so the node lets the record go.
    expect(fake.savedRecord()).toBeUndefined();
    await setup.discard();
    expect(setup.getState()).toEqual({ kind: "idle" });
    expect(fake.savedRecord()).toBeUndefined();
  });

  it("lets the user stop a transfer it cannot confirm, keeping it until the chain settles it", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: [undefined] });
    const setup = createRedeemSetup(fake.ports);
    const run = setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await setup.discard();
    await run;
    const states = recordStates(setup);
    await tick();
    expect(setup.getState()).toEqual({ kind: "idle" });
    expect(states).toEqual([]);
    expect(fake.savedRecord()).toEqual({ ...RECORD, isDiscarded: true });
    setup.stop();
  });

  it("lets discard finish while the node is paused, when the stop came during a save", async () => {
    const fake = fakePorts({
      record: RECORD,
      txStatuses: [undefined, "committed"],
      holdSaveOf: "channel",
      status: { phase: "paused", channels: [] },
    });
    const setup = createRedeemSetup(fake.ports);
    void setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await new Promise<void>((resolve) => {
      const wait = (): void => {
        if (fake.calls.includes("saveSetup:channel")) resolve();
        else setTimeout(wait, 1);
      };
      wait();
    });
    expect(setup.getState().kind).toBe("unknown");
    const discarded = setup.discard();
    fake.releaseSave();
    const outcome = await Promise.race([
      discarded.then(() => "settled"),
      new Promise<string>((resolve) =>
        setTimeout(() => {
          resolve("hung");
        }, 200),
      ),
    ]);
    expect(outcome).toBe("settled");
    expect(setup.getState()).toEqual({ kind: "idle" });
    expect(fake.savedRecord()).toMatchObject({ step: "channel", isDiscarded: true });
    setup.stop();
  });

  it("keeps a transfer it cannot confirm as unknown and polls it again, never redeeming again", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: [undefined] });
    const setup = createRedeemSetup(fake.ports);
    const run = setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await tick();
    setup.stop();
    await run;
    expect(fake.calls.filter((call) => call === "readTxStatus").length).toBeGreaterThan(1);
    expect(fake.calls).not.toContain("redeem");
    expect(setup.getState()).toMatchObject({ kind: "unknown", step: "transfer" });
  });
});

describe("the balance shown while a merge moves it", () => {
  const WORKING: SetupState = { kind: "working", step: "channel", isWaitingForNode: false };
  const moved = 1900n * SHANNONS_PER_CKB;

  it("shows what the closed channels held while no channel is ready", () => {
    const merging: SetupState = { ...WORKING, isMerging: true, carriedShannons: moved };
    expect(shownBalance(undefined, merging)).toBe(moved);
    expect(shownBalance(0n, merging)).toBe(moved);
  });

  it("never counts the same funds twice while the old channel is still listed ready", () => {
    const merging: SetupState = { ...WORKING, isMerging: true, carriedShannons: moved };
    expect(shownBalance(moved, merging)).toBe(moved);
  });

  it("shows the channels' balance as it is outside a merge, or when the amount is not known", () => {
    expect(shownBalance(42n, WORKING)).toBe(42n);
    expect(shownBalance(undefined, { ...WORKING, isMerging: true })).toBeUndefined();
    expect(shownBalance(42n, { kind: "idle" })).toBe(42n);
  });
});

describe("the channel step", () => {
  const CHANNEL_RECORD: SetupRecord = { ...RECORD, step: "channel" };

  it("funds a first channel with the transfer minus the change cell it must leave", async () => {
    const fake = fakePorts({ record: CHANNEL_RECORD, onChainShannons: AMOUNT_SHANNONS });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.opens).toEqual([
      { fundingShannons: AMOUNT_SHANNONS - FUNDING_FEE_HEADROOM_SHANNONS },
    ]);
  });

  it("uses a change cell left by an earlier channel, so a later voucher funds in full", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      onChainShannons: AMOUNT_SHANNONS + FUNDING_FEE_HEADROOM_SHANNONS,
    });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.opens).toEqual([{ fundingShannons: AMOUNT_SHANNONS }]);
  });

  it("uses part of a smaller leftover, always leaving one change cell", async () => {
    const leftover = 30n * SHANNONS_PER_CKB;
    const fake = fakePorts({ record: CHANNEL_RECORD, onChainShannons: AMOUNT_SHANNONS + leftover });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.opens).toEqual([
      { fundingShannons: AMOUNT_SHANNONS + leftover - FUNDING_FEE_HEADROOM_SHANNONS },
    ]);
  });

  it("never funds more than the transfer, whatever else the node's key holds", async () => {
    const fake = fakePorts({ record: CHANNEL_RECORD, onChainShannons: 10_000n * SHANNONS_PER_CKB });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.opens).toEqual([{ fundingShannons: AMOUNT_SHANNONS }]);
  });

  it("refuses to open before the money is on the node's key", async () => {
    const fake = fakePorts({ record: CHANNEL_RECORD, onChainShannons: 10n * SHANNONS_PER_CKB });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      code: "SETUP_FUNDS_NOT_ARRIVED",
      next: "retry",
    });
    expect(fake.calls).not.toContain("openOneWayChannel");
  });

  it("saves the channels that existed before it opens, then remembers the new one and is ready", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      listings: [[channel(OLD_CHANNEL_ID, "Closed")]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(fake.saved[0]?.priorChannelIds).toEqual([OLD_CHANNEL_ID]);
    expect(fake.calls.indexOf("saveSetup:channel")).toBeLessThan(
      fake.calls.indexOf("openOneWayChannel"),
    );
    expect(fake.remembered).toEqual([
      { channelId: CHANNEL_ID, peerPubkey: PUBKEY, peerAddress: NODE_ADDRESS },
    ]);
    expect(fake.savedRecord()).toMatchObject({ step: "ready", channelId: CHANNEL_ID });
    expect(setup.getState()).toEqual({
      kind: "ready",
      channelId: CHANNEL_ID,
      balanceShannons: BALANCE_SHANNONS,
      transfer: { amountShannons: AMOUNT_SHANNONS, isRateSimulated: true },
    });
  });

  it("shows a channel that closed while opening as failed", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      open: opened("failed", channel(CHANNEL_ID, "Closed")),
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      code: "CHANNEL_OPEN_FAILED",
      next: "retry",
    });
  });

  it.each(["OPEN_NOT_ONE_WAY", "OPEN_BELOW_MINIMUM"] as const)(
    "shows the open refusal %s as its own state",
    async (refusal) => {
      const fake = fakePorts({ record: CHANNEL_RECORD, open: { refuse: refusal } });
      const setup = createRedeemSetup(fake.ports);
      await setup.resume();
      expect(setup.getState()).toMatchObject({
        kind: "refused",
        step: "channel",
        code: refusal,
        next: "none",
        canDiscard: true,
      });
    },
  );

  it("refuses a transfer too small for a channel without asking the node", async () => {
    const fake = fakePorts({
      record: { ...CHANNEL_RECORD, amountShannons: 100n * SHANNONS_PER_CKB },
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({ code: "OPEN_BELOW_MINIMUM" });
    expect(fake.calls).not.toContain("openOneWayChannel");
  });

  it("polls a channel it cannot confirm by its id, never opening a second one", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      open: {
        outcome: "timeout",
        lastObserved: channel(CHANNEL_ID, "AwaitingChannelReady"),
        temporaryChannelId: "0xtemp",
      },
      listings: [
        [],
        [channel(CHANNEL_ID, "AwaitingChannelReady")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    const states = recordStates(setup);
    await setup.resume();
    expect(states).toContainEqual(expect.objectContaining({ kind: "unknown", step: "channel" }));
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(
      fake.saved.some((saved) => saved.channelId === CHANNEL_ID && saved.step === "channel"),
    ).toBe(true);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("treats a failed open that left a new channel as not confirmed yet, never opening again", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      open: new Error("list_channels failed after open_channel"),
      listings: [
        [],
        [channel(CHANNEL_ID, "NegotiatingFunding")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    const states = recordStates(setup);
    await setup.resume();
    expect(states).toContainEqual(expect.objectContaining({ kind: "unknown", step: "channel" }));
    expect(states.some((state) => state.kind === "refused")).toBe(false);
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("shows a reseller node that does not answer, and trying again finds the channel instead of opening twice", async () => {
    const fake = fakePorts({
      record: CHANNEL_RECORD,
      open: new Error("connect_peer failed"),
      listings: [
        [],
        [],
        [channel(CHANNEL_ID, "NegotiatingFunding")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      code: "RESELLER_NODE_UNREACHABLE",
      next: "retry",
      canDiscard: true,
    });
    await setup.retry();
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });
});

describe("resuming after the app was reopened", () => {
  it("polls the saved transaction at the transfer step, with no code and no request to the reseller", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: ["committed"] });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(fake.calls[0]).toBe("readTxStatus");
    expect(fake.calls).not.toContain("redeem");
    expect(setup.getState().kind).toBe("ready");
  });

  it.each(["NegotiatingFunding", "AwaitingChannelReady", "ChannelReady"] as const)(
    "never opens a second channel while this setup's channel is listed in %s",
    async (stateName) => {
      const fake = fakePorts({
        record: { ...RECORD, step: "channel", priorChannelIds: [OLD_CHANNEL_ID] },
        listings: [
          [channel(OLD_CHANNEL_ID, "ChannelReady"), channel(CHANNEL_ID, stateName)],
          [channel(OLD_CHANNEL_ID, "ChannelReady"), channel(CHANNEL_ID, "ChannelReady")],
        ],
      });
      const setup = createRedeemSetup(fake.ports);
      await setup.resume();
      expect(fake.calls).not.toContain("openOneWayChannel");
      expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
    },
  );

  it("takes a channel still being funded as this setup's even when the open was never saved", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      listings: [
        [channel(CHANNEL_ID, "AwaitingChannelReady")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(fake.calls).not.toContain("openOneWayChannel");
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("closes an older ready channel to the node's own key, then opens one channel with both", async () => {
    const carried = 300n * SHANNONS_PER_CKB;
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      listings: [[channel(OLD_CHANNEL_ID, "ChannelReady")]],
      onChainSequence: [AMOUNT_SHANNONS, AMOUNT_SHANNONS + carried],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(fake.closes).toEqual([{ channelId: OLD_CHANNEL_ID, closeScript: NODE_LOCK }]);
    expect(fake.txReads).toContain(CLOSE_TX_HASH);
    expect(fake.calls.indexOf("closeChannel")).toBeLessThan(
      fake.calls.indexOf("openOneWayChannel"),
    );
    expect(fake.saved[0]?.mergedChannelIds).toEqual([OLD_CHANNEL_ID]);
    expect(fake.opens).toEqual([
      { fundingShannons: AMOUNT_SHANNONS + carried - FUNDING_FEE_HEADROOM_SHANNONS },
    ]);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("shows the merge and the balance it moves, from the close until the new channel is ready", async () => {
    const moved = 1900n * SHANNONS_PER_CKB;
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      listings: [[channel(OLD_CHANNEL_ID, "ChannelReady", { local_balance: moved })]],
    });
    const setup = createRedeemSetup(fake.ports);
    const seen: SetupState[] = [];
    setup.subscribe(() => seen.push(setup.getState()));
    await setup.resume();
    const merging = seen.filter((state) => mergeView(state) !== undefined);
    expect(merging.length).toBeGreaterThan(1);
    expect(merging.map(mergeView)).toEqual(merging.map(() => ({ carriedShannons: moved })));
    expect(seen.at(-1)).toMatchObject({ kind: "ready" });
    expect(mergeView(setup.getState())).toBeUndefined();
  });

  it("still shows a merge it goes on with after a reload, without the moved amount", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel", mergedChannelIds: [OLD_CHANNEL_ID] },
      listings: [[channel(OLD_CHANNEL_ID, "Closed")]],
    });
    const setup = createRedeemSetup(fake.ports);
    const seen: SetupState[] = [];
    setup.subscribe(() => seen.push(setup.getState()));
    await setup.resume();
    expect(seen.map(mergeView)).toContainEqual({});
  });

  it("opens with what is on the key when the older channel's close is not confirmed in time", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      listings: [[channel(OLD_CHANNEL_ID, "ChannelReady")]],
      close: closed("timeout"),
    });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.closes).toHaveLength(1);
    expect(fake.opens).toEqual([
      { fundingShannons: AMOUNT_SHANNONS - FUNDING_FEE_HEADROOM_SHANNONS },
    ]);
  });

  it("goes on with a close already asked by waiting for it, never asking again", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel", mergedChannelIds: [OLD_CHANNEL_ID] },
      listings: [[channel(OLD_CHANNEL_ID, "ShuttingDown")]],
    });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.calls).not.toContain("closeChannel");
    expect(fake.calls).toContain(`waitForClose:${OLD_CHANNEL_ID}`);
    expect(fake.calls).toContain("openOneWayChannel");
  });

  it("opens with no close for an older channel that is not ready", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      listings: [[channel(OLD_CHANNEL_ID, "Closed")]],
    });
    await createRedeemSetup(fake.ports).resume();
    expect(fake.calls).not.toContain("closeChannel");
    expect(fake.opens).toHaveLength(1);
  });

  it("shows a ready setup with the channel's balance, changing nothing", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "ready", channelId: CHANNEL_ID },
      listings: [[channel(CHANNEL_ID, "ChannelReady", { local_balance: 42n })]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await tick();
    expect(setup.getState()).toMatchObject({
      kind: "ready",
      channelId: CHANNEL_ID,
      balanceShannons: 42n,
    });
    expect(fake.calls).toEqual(["listChannels"]);
  });

  it.each<[string, readonly Channel[]]>([
    ["closed", [channel(CHANNEL_ID, "Closed")]],
    ["shutting down", [channel(CHANNEL_ID, "ShuttingDown")]],
    ["no longer listed", []],
  ])("drops a ready setup whose channel is %s, claiming no balance", async (_case, listed) => {
    const fake = fakePorts({
      record: { ...RECORD, step: "ready", channelId: CHANNEL_ID },
      listings: [listed],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await tick();
    expect(setup.getState()).toEqual({ kind: "idle" });
    expect(fake.calls).toContain("clearSetup");
    expect(fake.savedRecord()).toBeUndefined();
  });

  it("takes a new code at once while a ready setup waits for the node to read its balance", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "ready", channelId: CHANNEL_ID },
      status: { phase: "starting", channels: [] },
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({ kind: "ready" });
    const run = setup.start(CODE);
    await tick();
    expect(setup.getState()).toMatchObject({
      kind: "working",
      step: "code",
      isWaitingForNode: true,
    });
    fake.setStatus(READY);
    await run;
    expect(fake.calls).toContain("redeem");
  });

  it("shows the form when nothing is saved", async () => {
    const fake = fakePorts();
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toEqual({ kind: "idle" });
  });

  it("resumes only once per page", async () => {
    const fake = fakePorts({ record: { ...RECORD, step: "ready", channelId: CHANNEL_ID } });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await setup.resume();
    expect(fake.calls.filter((call) => call === "listChannels")).toHaveLength(1);
  });

  it("polls again when resumed after a stop", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: [undefined] });
    const setup = createRedeemSetup(fake.ports);
    const first = setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    setup.stop();
    await first;
    const reads = fake.calls.length;
    const second = setup.resume();
    await tick();
    expect(fake.calls.length).toBeGreaterThan(reads);
    setup.stop();
    await second;
  });

  it("polls again when resumed right after a stop, before the stopped run ended", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: [undefined] });
    const setup = createRedeemSetup(fake.ports);
    void setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    setup.stop();
    const reads = fake.calls.length;
    const second = setup.resume();
    await tick();
    expect(fake.calls.length).toBeGreaterThan(reads);
    setup.stop();
    await second;
  });

  it("ends polling on stop without changing the saved record", async () => {
    const fake = fakePorts({ record: RECORD, txStatuses: [undefined] });
    const setup = createRedeemSetup(fake.ports);
    const run = setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    setup.stop();
    await run;
    const reads = fake.calls.length;
    await tick();
    expect(fake.calls).toHaveLength(reads);
    expect(fake.saved).toEqual([]);
    expect(fake.savedRecord()).toEqual(RECORD);
  });
});

describe("what the amount is called", () => {
  it("reports a balance only at ready; before that the amount is only on its way", async () => {
    const fake = fakePorts({ redeem: { unconfirmed: TRANSFER, isRejected: false } });
    const setup = createRedeemSetup(fake.ports);
    const states = recordStates(setup);
    await setup.start(CODE);
    const beforeReady = states.filter((state) => state.kind !== "ready");
    expect(beforeReady.length).toBeGreaterThan(0);
    for (const state of beforeReady) expect(state).not.toHaveProperty("balanceShannons");
    const onItsWay = states.find((state) => state.kind === "working" && state.step === "transfer");
    expect(onItsWay).toMatchObject({ transfer: { amountShannons: AMOUNT_SHANNONS } });
    expect(states.at(-1)).toMatchObject({ kind: "ready", balanceShannons: BALANCE_SHANNONS });
  });
});

describe("stopping a setup that cannot go on", () => {
  const OTHER_TX_HASH = `0x${"99".repeat(32)}`;

  it("offers to stop a setup in progress when a new code is entered, then takes the code", async () => {
    const fake = fakePorts({ record: { ...RECORD, txHash: OTHER_TX_HASH } });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({
      code: "SETUP_IN_PROGRESS",
      next: "retry",
      canDiscard: true,
    });
    await setup.discard();
    expect(fake.saved.at(-1)).toMatchObject({ isDiscarded: true });
    await setup.start(CODE);
    expect(fake.calls).toContain("redeem");
    expect(setup.getState().kind).toBe("ready");
  });

  it("goes on with the stopped setup when the same code gives the same transfer, never opening again", async () => {
    const fake = fakePorts({
      record: {
        ...RECORD,
        step: "channel",
        priorChannelIds: [],
        openAskedAtMs: 2000,
        isDiscarded: true,
      },
      listings: [
        [channel(CHANNEL_ID, "NegotiatingFunding")],
        [channel(CHANNEL_ID, "NegotiatingFunding")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toEqual({ kind: "idle" });
    await setup.start(CODE);
    expect(fake.calls).not.toContain("openOneWayChannel");
    expect(fake.savedRecord()).not.toHaveProperty("isDiscarded");
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("never takes the channel of a stopped setup for a new voucher", async () => {
    const fake = fakePorts({
      record: {
        ...RECORD,
        txHash: OTHER_TX_HASH,
        step: "channel",
        priorChannelIds: [],
        openAskedAtMs: 2000,
        isDiscarded: true,
      },
      listings: [[channel(OLD_CHANNEL_ID, "AwaitingChannelReady")]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });
});

describe("settling a stopped setup from the chain and the node", () => {
  const OTHER_TX_HASH = `0x${"99".repeat(32)}`;
  const STOPPED_OPEN: SetupRecord = {
    ...RECORD,
    txHash: OTHER_TX_HASH,
    step: "channel",
    priorChannelIds: [],
    openAskedAtMs: 4000,
    isDiscarded: true,
  };

  it.each(["committed", "rejected"])(
    "clears a stopped transfer the chain reads as %s",
    async (status) => {
      const fake = fakePorts({ record: { ...RECORD, isDiscarded: true }, txStatuses: [status] });
      const setup = createRedeemSetup(fake.ports);
      await setup.resume();
      await tick();
      expect(setup.getState()).toEqual({ kind: "idle" });
      expect(fake.calls).toContain("clearSetup");
      expect(fake.savedRecord()).toBeUndefined();
    },
  );

  it.each(["pending", "proposed"])(
    "keeps a stopped transfer the chain reads as %s, however long ago it was saved",
    async (status) => {
      const fake = fakePorts({
        record: { ...RECORD, isDiscarded: true },
        txStatuses: [status],
        transferSettleMs: 0,
      });
      const setup = createRedeemSetup(fake.ports);
      await setup.resume();
      await tick();
      expect(fake.calls).not.toContain("clearSetup");
      expect(fake.savedRecord()).toEqual({ ...RECORD, isDiscarded: true });
      setup.stop();
    },
  );

  it.each<[string, string | undefined]>([
    ["unknown", "unknown"],
    ["not found", undefined],
  ])(
    "lets a stopped transfer the chain reads as %s go only after the window",
    async (_case, status) => {
      // RECORD was saved at 1000 and the clock reads 5000.
      const early = fakePorts({
        record: { ...RECORD, isDiscarded: true },
        txStatuses: [status],
        transferSettleMs: 4001,
      });
      const waiting = createRedeemSetup(early.ports);
      await waiting.resume();
      await tick();
      expect(early.calls).not.toContain("clearSetup");
      expect(early.savedRecord()).toEqual({ ...RECORD, isDiscarded: true });
      waiting.stop();

      const late = fakePorts({
        record: { ...RECORD, isDiscarded: true },
        txStatuses: [status],
        transferSettleMs: 4000,
      });
      const settling = createRedeemSetup(late.ports);
      await settling.resume();
      await tick();
      expect(late.calls).toContain("clearSetup");
      expect(late.savedRecord()).toBeUndefined();
      settling.stop();
    },
  );

  it("recovers a stopped transfer when its code is entered again, redeeming it once", async () => {
    const fake = fakePorts({
      record: { ...RECORD, isDiscarded: true },
      txStatuses: [undefined, "committed"],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(fake.calls.filter((call) => call === "redeem")).toHaveLength(1);
    expect(fake.saved.filter((saved) => saved.startedAtMs !== RECORD.startedAtMs)).toEqual([]);
    expect(fake.txReads.every((hash) => hash === TX_HASH)).toBe(true);
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
    expect(fake.savedRecord()).not.toHaveProperty("isDiscarded");
  });

  it("makes a different voucher wait while a stopped transfer is pending, then goes on with the stopped one", async () => {
    const OTHER_TRANSFER: SetupRecord = { ...RECORD, txHash: OTHER_TX_HASH, isDiscarded: true };
    const fake = fakePorts({ record: OTHER_TRANSFER, txStatuses: ["pending"] });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toEqual({
      kind: "refused",
      step: "code",
      code: "SETUP_STOPPED_TRANSFER_PENDING",
      next: "retry",
      canDiscard: false,
    });
    expect(fake.saved.some((saved) => saved.txHash === TX_HASH)).toBe(false);
    void setup.retry();
    await stateWhen(setup, (state) => state.kind === "unknown");
    expect(setup.getState()).toMatchObject({ kind: "unknown", step: "transfer" });
    expect(fake.txReads.every((hash) => hash === OTHER_TX_HASH)).toBe(true);
    expect(fake.savedRecord()).toEqual({ ...RECORD, txHash: OTHER_TX_HASH });
    setup.stop();
  });

  it("keeps checking a stopped open after a failed listing", async () => {
    const fake = fakePorts({
      record: STOPPED_OPEN,
      listings: [
        new Error("list_channels failed"),
        [channel(OLD_CHANNEL_ID, "NegotiatingFunding")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await tick();
    expect(fake.remembered).toEqual([
      { channelId: OLD_CHANNEL_ID, peerPubkey: PUBKEY, peerAddress: NODE_ADDRESS },
    ]);
    expect(fake.savedRecord()).not.toHaveProperty("openAskedAtMs");
    setup.stop();
  });

  it("adopts the channel a stopped open made: remembered with the keys, no longer holding them", async () => {
    const fake = fakePorts({
      record: STOPPED_OPEN,
      listings: [[channel(OLD_CHANNEL_ID, "NegotiatingFunding")]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await tick();
    expect(fake.remembered).toEqual([
      { channelId: OLD_CHANNEL_ID, peerPubkey: PUBKEY, peerAddress: NODE_ADDRESS },
    ]);
    const settled = fake.savedRecord();
    expect(settled).toMatchObject({ channelId: OLD_CHANNEL_ID, isDiscarded: true });
    expect(settled).not.toHaveProperty("openAskedAtMs");
    setup.stop();
  });

  it("lets a stopped open with no channel go only after the settle window", async () => {
    const early = fakePorts({ record: STOPPED_OPEN, openSettleMs: 60_000 });
    const waiting = createRedeemSetup(early.ports);
    await waiting.resume();
    await tick();
    expect(early.savedRecord()).toEqual(STOPPED_OPEN);
    waiting.stop();

    const late = fakePorts({ record: STOPPED_OPEN, openSettleMs: 1000 });
    const settling = createRedeemSetup(late.ports);
    await settling.resume();
    await tick();
    expect(late.savedRecord()).not.toHaveProperty("openAskedAtMs");
    expect(late.remembered).toEqual([]);
    settling.stop();
  });

  it("never lets a new voucher take the channel of a stopped open that the node lists late", async () => {
    const fake = fakePorts({
      record: STOPPED_OPEN,
      openSettleMs: 60_000,
      listings: [
        [],
        [channel(OLD_CHANNEL_ID, "NegotiatingFunding")],
        [channel(OLD_CHANNEL_ID, "NegotiatingFunding")],
        [channel(OLD_CHANNEL_ID, "AwaitingChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ code: "SETUP_STOPPED_OPEN_PENDING" });
    expect(fake.calls).not.toContain("redeem");
    expect(fake.saved.some((saved) => saved.txHash === TX_HASH)).toBe(false);
    setup.stop();

    await setup.start(CODE);
    expect(fake.remembered[0]).toEqual({
      channelId: OLD_CHANNEL_ID,
      peerPubkey: PUBKEY,
      peerAddress: NODE_ADDRESS,
    });
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    expect(fake.savedRecord()?.priorChannelIds).toContain(OLD_CHANNEL_ID);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });
});

describe("a setup no step is running is settled too, so the keys are never held for good", () => {
  const OPEN_FAILED: SetupRecord = { ...RECORD, step: "channel" };
  const NODE: StoredNode = {
    keys: { nodeKey: new Uint8Array(32).fill(1), ckbKey: new Uint8Array(32).fill(2) },
    databasePrefix: "payasyouask:testnet:one",
    knownChannels: [],
  };

  // The wallet's own guards, reading the record the runner saved.
  async function walletRefusals(loadSetup: () => Promise<SetupRecord | undefined>) {
    const sweep = await sweepOnChain({
      port: {
        onChainShannons: () => Promise.resolve(AMOUNT_SHANNONS),
        signSweep: () => Promise.resolve({ txHash: TX_HASH, signedTx: "0x00" }),
        broadcast: () => Promise.resolve(),
        readStatus: () => Promise.resolve("committed"),
      },
      to: { code_hash: `0x${"00".repeat(32)}`, hash_type: "type", args: "0x" },
      channels: [],
      loadSetup,
      intervals: { pollIntervalMs: 1, timeoutMs: 0 },
    });
    const restore = await restoreNodeKeys({
      store: {
        load: () => Promise.resolve(NODE),
        loadSetup,
        replaceNode: () => Promise.resolve(),
        saveBackupMark: () => Promise.resolve(),
      },
      keys: { nodeKey: new Uint8Array(32).fill(3), ckbKey: new Uint8Array(32).fill(4) },
      newDatabasePrefix: () => "payasyouask:testnet:two",
      readOnChainShannons: () => Promise.resolve(0n),
    });
    // Another tab holding the lock ends removal right after the setup check.
    const remove = await removeNode({
      listChannels: () => Promise.resolve([]),
      loadSetup,
      stopNode: () => Promise.resolve(),
      lockStore: () => Promise.resolve({ refuse: "NODE_IN_OTHER_TAB" as const }),
      factory: {} as DatabaseFactory,
      databasePrefix: NODE.databasePrefix,
    });
    return {
      sweep: "refuse" in sweep ? sweep.refuse : "sent",
      restore: "refuse" in restore ? restore.refuse : restore.ok,
      remove: "refuse" in remove ? remove.refuse : "removed",
    };
  }

  it("holds the keys after a failed open until the window ends, then lets them go", async () => {
    const fake = fakePorts({
      record: OPEN_FAILED,
      open: new Error("connect_peer failed"),
      listings: [[]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({ code: "RESELLER_NODE_UNREACHABLE" });
    await tick();
    expect(fake.savedRecord()).toMatchObject({ openAskedAtMs: 5000 });
    const loadSetup = () => fake.ports.store.loadSetup();
    expect(await walletRefusals(loadSetup)).toEqual({
      sweep: "SWEEP_SETUP_OPENING",
      restore: "RESTORE_SETUP_IN_PROGRESS",
      remove: "CLEAR_SETUP_IN_PROGRESS",
    });
    fake.setNow(5000 + 60_000);
    await tick();
    expect(fake.savedRecord()).not.toHaveProperty("openAskedAtMs");
    expect(fake.remembered).toEqual([]);
    expect(await walletRefusals(loadSetup)).toEqual({
      sweep: "sent",
      restore: "RESTORED",
      remove: "NODE_IN_OTHER_TAB",
    });
    setup.stop();
  });

  it("adopts a channel listed late after the open was refused, remembering it with the keys", async () => {
    const fake = fakePorts({
      record: OPEN_FAILED,
      open: opened("failed", channel(CHANNEL_ID, "Closed")),
      listings: [[], [], [channel(OLD_CHANNEL_ID, "NegotiatingFunding")]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({ code: "CHANNEL_OPEN_FAILED" });
    await tick();
    expect(fake.remembered).toEqual([
      { channelId: OLD_CHANNEL_ID, peerPubkey: PUBKEY, peerAddress: NODE_ADDRESS },
    ]);
    expect(fake.savedRecord()).toMatchObject({ channelId: OLD_CHANNEL_ID });
    expect(fake.savedRecord()).not.toHaveProperty("openAskedAtMs");
    setup.stop();
  });

  it("says it can't confirm an open never listed within the window, never that it failed", async () => {
    const fake = fakePorts({
      record: OPEN_FAILED,
      open: { outcome: "timeout", lastObserved: undefined, temporaryChannelId: "0xtemp" },
      listings: [[]],
    });
    const setup = createRedeemSetup(fake.ports);
    const run = setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    expect(fake.savedRecord()).toMatchObject({ openAskedAtMs: 5000 });
    fake.setNow(5000 + 60_000);
    await run;
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      code: "CHANNEL_OPEN_UNCONFIRMED",
      next: "retry",
      canDiscard: true,
    });
    expect(fake.savedRecord()).not.toHaveProperty("openAskedAtMs");
    // Kept, so a channel listed later is still taken over rather than opened again.
    expect(fake.savedRecord()?.priorChannelIds).toEqual([]);
    expect(fake.calls.filter((call) => call === "openOneWayChannel")).toHaveLength(1);
    setup.stop();
  });

  it("moves a setup the user still wants on to its channel step once its transfer commits", async () => {
    const fake = fakePorts({ record: RECORD, status: { phase: "starting", channels: [] } });
    const setup = createRedeemSetup(fake.ports);
    // The node is still starting, so the run refuses at once and the check waits for the node.
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ code: "SETUP_IN_PROGRESS" });
    fake.setStatus(READY);
    await tick();
    expect(fake.savedRecord()).toEqual({ ...RECORD, step: "channel" });
    setup.stop();
  });
});

describe("the background check outlives every run", () => {
  it.each<[string, Fakes]>([
    ["the kit refuses the code", { redeem: { refuse: "VOUCHER_UNKNOWN" } }],
    ["the kit is unavailable", { redeem: { unavailable: "RATE_UNAVAILABLE" } }],
    ["an early refusal", { resellerRefuse: "RESELLER_NOT_CONFIGURED" }],
  ])("still settles a stopped transfer after %s", async (_case, fakes) => {
    const fake = fakePorts({ ...fakes, record: { ...RECORD, isDiscarded: true } });
    fake.setTxStatus("pending");
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    await setup.start(CODE);
    expect(setup.getState().kind).toBe("refused");
    expect(fake.calls).not.toContain("clearSetup");
    fake.setTxStatus("committed");
    await tick();
    expect(fake.calls).toContain("clearSetup");
    expect(fake.savedRecord()).toBeUndefined();
    setup.stop();
  });
});

describe("an open already asked is polled for, never asked again inside its window", () => {
  const ASKED: SetupRecord = {
    ...RECORD,
    step: "channel",
    priorChannelIds: [],
    openAskedAtMs: 4000,
  };
  const opensOf = (calls: readonly string[]) =>
    calls.filter((call) => call === "openOneWayChannel").length;

  it("does not open again on a retry after the reseller node did not answer", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      open: new Error("connect_peer failed"),
      listings: [[]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(setup.getState()).toMatchObject({ code: "RESELLER_NODE_UNREACHABLE" });
    expect(opensOf(fake.calls)).toBe(1);
    void setup.retry();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await tick();
    expect(setup.getState()).toMatchObject({ kind: "unknown", step: "channel" });
    expect(opensOf(fake.calls)).toBe(1);
    setup.stop();
  });

  it("does not open again when the app reopens inside the window", async () => {
    const fake = fakePorts({ record: ASKED, listings: [[]] });
    const setup = createRedeemSetup(fake.ports);
    void setup.resume();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await tick();
    expect(opensOf(fake.calls)).toBe(0);
    setup.stop();
  });

  it("does not open again when the user goes on with a stopped setup inside the window", async () => {
    const fake = fakePorts({ record: { ...ASKED, isDiscarded: true }, listings: [[]] });
    const setup = createRedeemSetup(fake.ports);
    await setup.start(CODE);
    expect(setup.getState()).toMatchObject({ code: "SETUP_STOPPED_OPEN_PENDING" });
    void setup.retry();
    await stateWhen(setup, (state) => state.kind === "unknown");
    await tick();
    expect(opensOf(fake.calls)).toBe(0);
    expect(fake.calls).not.toContain("redeem");
    setup.stop();
  });

  it("takes over a channel listed late inside the window", async () => {
    const fake = fakePorts({
      record: ASKED,
      listings: [
        [],
        [channel(CHANNEL_ID, "NegotiatingFunding")],
        [channel(CHANNEL_ID, "ChannelReady")],
      ],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(opensOf(fake.calls)).toBe(0);
    expect(setup.getState()).toMatchObject({ kind: "ready", channelId: CHANNEL_ID });
  });

  it("opens exactly once on a retry after the window passed with no channel", async () => {
    const fake = fakePorts({
      record: { ...RECORD, step: "channel" },
      open: new Error("connect_peer failed"),
      listings: [[]],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(opensOf(fake.calls)).toBe(1);
    fake.setNow(5000 + 60_000);
    // The background check lets the asked open go once its window has passed.
    await tick();
    expect(fake.savedRecord()).not.toHaveProperty("openAskedAtMs");
    await setup.retry();
    expect(opensOf(fake.calls)).toBe(2);
    setup.stop();
  });
});

describe("withdrawing part of the channel", () => {
  const ckb = (amount: bigint): bigint => amount * SHANNONS_PER_CKB;
  const PART = ckb(300n);
  // The channel holds 1000 CKB; the key keeps a 62 CKB change cell, and the close returns the
  // balance and the 100 CKB reserve to it.
  const ready = channel(OLD_CHANNEL_ID, "ChannelReady", {
    local_balance: ckb(1000n),
    channel_outpoint: `${FUNDING_TX_HASH}00000000`,
  });
  const closedOld = channel(OLD_CHANNEL_ID, "Closed");
  const ON_CHAIN = [ckb(62n), ckb(62n), ckb(1162n), ckb(1162n), ckb(862n)];
  const ASK = { amountShannons: PART, to: TO_LOCK, address: USER_ADDRESS };

  it("closes the channel to the key, sends the amount, then opens again with the rest", async () => {
    const fake = fakePorts({ listings: [[ready]], onChainSequence: ON_CHAIN });
    const setup = createRedeemSetup(fake.ports);
    await setup.withdrawPart(ASK);
    expect(fake.closes).toEqual([{ channelId: OLD_CHANNEL_ID, closeScript: NODE_LOCK }]);
    expect(fake.sends).toEqual([{ to: TO_LOCK, amountShannons: PART }]);
    expect(fake.broadcasts).toEqual([SIGNED_TX]);
    expect(fake.txReads).toEqual([CLOSE_TX_HASH, SEND_TX_HASH]);
    expect(fake.opens).toEqual([{ fundingShannons: ckb(800n) }]);
    const order = ["closeChannel", "signSend", "broadcast", "openOneWayChannel"];
    expect(order.map((call) => fake.calls.indexOf(call))).toEqual(
      [...order.map((call) => fake.calls.indexOf(call))].sort((a, b) => a - b),
    );
    expect(fake.saved[0]).toMatchObject({
      step: "channel",
      txHash: FUNDING_TX_HASH,
      amountShannons: ckb(700n),
      mergedChannelIds: [OLD_CHANNEL_ID],
      withdrawal: { amountShannons: PART, to: TO_LOCK, address: USER_ADDRESS },
    });
    expect(setup.getState()).toMatchObject({
      kind: "ready",
      channelId: CHANNEL_ID,
      withdrawal: { amountShannons: PART, address: USER_ADDRESS, sendTxHash: SEND_TX_HASH },
    });
  });

  it("saves the signed send before it goes out, so a reload never signs a second one", async () => {
    const fake = fakePorts({ listings: [[ready]], onChainSequence: ON_CHAIN });
    await createRedeemSetup(fake.ports).withdrawPart(ASK);
    const signedAt = fake.calls.indexOf("signSend");
    expect(fake.calls[signedAt + 1]).toBe("saveSetup:channel");
    expect(fake.calls.indexOf("broadcast")).toBeGreaterThan(signedAt + 1);
    expect(fake.saved.find((saved) => saved.withdrawal?.sendTxHash !== undefined)).toMatchObject({
      withdrawal: { sendTxHash: SEND_TX_HASH, signedTx: SIGNED_TX, keyBeforeShannons: ckb(1162n) },
    });
  });

  it("goes on after a reload by sending the same transaction again, then opens once", async () => {
    const fake = fakePorts({
      record: {
        ...RECORD,
        step: "channel",
        txHash: FUNDING_TX_HASH,
        amountShannons: ckb(700n),
        priorChannelIds: [OLD_CHANNEL_ID],
        mergedChannelIds: [OLD_CHANNEL_ID],
        withdrawal: {
          ...ASK,
          keyBeforeShannons: ckb(1162n),
          sendTxHash: SEND_TX_HASH,
          signedTx: SIGNED_TX,
        },
      },
      listings: [[closedOld]],
      onChainShannons: ckb(862n),
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.resume();
    expect(fake.calls).not.toContain("signSend");
    expect(fake.calls).not.toContain("closeChannel");
    expect(fake.broadcasts).toEqual([SIGNED_TX]);
    expect(fake.opens).toEqual([{ fundingShannons: ckb(800n) }]);
    expect(setup.getState()).toMatchObject({ kind: "ready" });
  });

  it("polls a send whose broadcast failed, since it may be out anyway", async () => {
    const fake = fakePorts({
      listings: [[ready]],
      onChainSequence: ON_CHAIN,
      broadcastError: new Error("connection reset"),
    });
    await createRedeemSetup(fake.ports).withdrawPart(ASK);
    expect(fake.txReads).toContain(SEND_TX_HASH);
    expect(fake.opens).toHaveLength(1);
  });

  it("shows a rejected send as nothing sent, and trying again signs it again", async () => {
    const fake = fakePorts({
      listings: [[ready], [ready], [closedOld]],
      onChainSequence: [...ON_CHAIN.slice(0, 4), ckb(1162n), ckb(862n)],
      txStatuses: ["committed", "rejected", "committed"],
    });
    const setup = createRedeemSetup(fake.ports);
    await setup.withdrawPart(ASK);
    expect(setup.getState()).toMatchObject({
      kind: "refused",
      code: "WITHDRAW_SEND_REJECTED",
      next: "retry",
    });
    expect(fake.savedRecord()?.withdrawal?.sendTxHash).toBeUndefined();
    expect(fake.opens).toEqual([]);
    await setup.retry();
    expect(fake.sends).toHaveLength(2);
    expect(fake.closes).toHaveLength(1);
    expect(fake.opens).toEqual([{ fundingShannons: ckb(800n) }]);
  });

  it("shows what stays in the channel while it moves, never the amount sent away", async () => {
    const fake = fakePorts({ listings: [[ready]], onChainSequence: ON_CHAIN });
    const setup = createRedeemSetup(fake.ports);
    const seen: SetupState[] = [];
    setup.subscribe(() => seen.push(setup.getState()));
    await setup.withdrawPart(ASK);
    const moving = seen.filter((state) => mergeView(state) !== undefined);
    expect(moving.length).toBeGreaterThan(0);
    expect(moving.map(mergeView)).toEqual(moving.map(() => ({ carriedShannons: ckb(700n) })));
    const phases = seen.map((state) => withdrawalOf(state)?.phase);
    expect(phases).toContain("closing");
    expect(phases).toContain("sending");
    expect(phases).toContain("opening");
  });

  it.each([
    ["less than a cell at the address holds", ckb(60n), "WITHDRAW_PART_TOO_SMALL"],
    ["so much that under 10 CKB would be left", ckb(995n), "WITHDRAW_PART_TOO_LARGE"],
  ] as const)("refuses to send %s, closing nothing", async (_case, amountShannons, code) => {
    const fake = fakePorts({ listings: [[ready]], onChainSequence: ON_CHAIN });
    const setup = createRedeemSetup(fake.ports);
    await setup.withdrawPart({ ...ASK, amountShannons });
    expect(setup.getState()).toMatchObject({ kind: "refused", code, next: "form" });
    expect(fake.calls).not.toContain("closeChannel");
    expect(fake.saved).toEqual([]);
  });

  it("refuses while a payment is in flight, with no channel, or while a voucher is redeemed", async () => {
    const paying = channel(OLD_CHANNEL_ID, "ChannelReady", {
      channel_outpoint: `${FUNDING_TX_HASH}00000000`,
      offered_tlc_balance: 1n,
    });
    const cases = [
      [fakePorts({ listings: [[paying]] }), "WITHDRAW_PAYMENT_IN_FLIGHT"],
      [fakePorts({ listings: [[closedOld]] }), "WITHDRAW_NO_CHANNEL"],
      [fakePorts({ listings: [[ready]], record: RECORD }), "WITHDRAW_BUSY"],
    ] as const;
    for (const [fake, code] of cases) {
      const setup = createRedeemSetup(fake.ports);
      await setup.withdrawPart(ASK);
      expect(setup.getState()).toMatchObject({ kind: "refused", code });
      expect(fake.calls).not.toContain("closeChannel");
    }
  });
});

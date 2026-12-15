import {
  FiberRpcError,
  type Channel,
  type ChannelStateName,
  type OpenChannelParams,
  type ShutdownChannelParams,
} from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  createChannelRecycler,
  decideClose,
  type RecyclePolicy,
} from "#src/channels/channel-recycler.ts";
import {
  createScriptedChannelClient,
  FAKE_OTHER_PEER_PUBKEY,
  FAKE_SERVICE_PUBKEY,
  FAKE_USER_PUBKEYS,
  wireChannel,
  type WireChannelInput,
} from "#test/fixtures/fnn-list-channels.ts";
import { createLogger } from "#src/logging/logger.ts";

const CKB = 100_000_000n;
const DAY_MS = 86_400_000;
const CREATED_AT_MS = 1_800_000_000_000;
const REFILL_OFF_POLICY: RecyclePolicy = {
  servicePubkey: FAKE_SERVICE_PUBKEY,
  dustBelowShannons: CKB,
  idleAfterMs: 30 * DAY_MS,
  minOutboundShannons: 1000n * CKB,
};
const POLICY: RecyclePolicy = { ...REFILL_OFF_POLICY, refillFundingShannons: 2000n * CKB };

type Overrides = Partial<WireChannelInput> & {
  readonly flags?: readonly string[];
  readonly receivedTlcShannons?: bigint;
};

// Constructed in the fnn 0.10.1 shape and decoded by the real client; not recorded.
async function channel(overrides: Overrides = {}): Promise<Channel> {
  const { flags, receivedTlcShannons, ...input } = overrides;
  const wire: Record<string, unknown> = {
    ...wireChannel({
      idByte: "11",
      pubkey: FAKE_USER_PUBKEYS[0],
      isAcceptor: true,
      state: "ChannelReady",
      localBalanceShannons: 400n * CKB,
      remoteBalanceShannons: 0n,
      ...input,
    }),
    created_at: `0x${CREATED_AT_MS.toString(16)}`,
  };
  if (flags !== undefined) {
    wire.state = { state_name: input.state ?? "Closed", state_flags: flags };
  }
  if (receivedTlcShannons !== undefined) {
    wire.received_tlc_balance = `0x${receivedTlcShannons.toString(16)}`;
  }
  const [decoded] = await createScriptedChannelClient(() => [wire]).listChannels();
  if (decoded === undefined) throw new Error("no channel decoded");
  return decoded;
}

const service = (state: ChannelStateName, localBalanceShannons: bigint) =>
  channel({
    idByte: "21",
    pubkey: FAKE_SERVICE_PUBKEY,
    isAcceptor: false,
    isOneWay: false,
    isPublic: true,
    state,
    localBalanceShannons,
  });

type Step = readonly Channel[] | FiberRpcError;

function setup(input: {
  readonly lists: Step[];
  readonly shutdownError?: FiberRpcError;
  readonly openError?: FiberRpcError;
  readonly policy?: RecyclePolicy;
  readonly nowMs?: () => number;
}) {
  const shutdowns: ShutdownChannelParams[] = [];
  const opens: OpenChannelParams[] = [];
  const lines: string[] = [];
  let lastList: readonly Channel[] = [];
  const recycler = createChannelRecycler({
    client: {
      listChannels: () => {
        const step = input.lists.shift() ?? lastList;
        if (step instanceof FiberRpcError) return Promise.reject(step);
        lastList = step;
        return Promise.resolve(step);
      },
      shutdownChannel: (params) => {
        shutdowns.push(params);
        return input.shutdownError === undefined
          ? Promise.resolve(undefined)
          : Promise.reject(input.shutdownError);
      },
      openChannel: (params) => {
        opens.push(params);
        return input.openError === undefined
          ? Promise.resolve({ temporary_channel_id: `0x${"aa".repeat(32)}` })
          : Promise.reject(input.openError);
      },
    },
    policy: input.policy ?? POLICY,
    logger: createLogger({ secrets: [], write: (line) => lines.push(line) }),
    intervalMs: 60_000,
    closeWaitMs: 20,
    closePollIntervalMs: 1,
    nowMs: input.nowMs ?? (() => CREATED_AT_MS + DAY_MS),
  });
  return { recycler, shutdowns, opens, lines };
}

const AFTER_IDLE_MS = CREATED_AT_MS + 31 * DAY_MS;
const BEFORE_IDLE_MS = CREATED_AT_MS + DAY_MS;

describe("decideClose", () => {
  it("closes a channel the user has spent to zero", async () => {
    expect(decideClose(await channel(), POLICY, BEFORE_IDLE_MS)).toEqual({ close: "spent" });
  });

  it("closes a channel with dust only once it is idle", async () => {
    const dust = await channel({ remoteBalanceShannons: CKB - 1n });
    expect(decideClose(dust, POLICY, BEFORE_IDLE_MS)).toEqual({ refuse: "RECYCLE_NOT_IDLE" });
    expect(decideClose(dust, POLICY, AFTER_IDLE_MS)).toEqual({ close: "idle" });
  });

  it("refuses a channel whose user balance buys a use, however old", async () => {
    const spendable = await channel({ remoteBalanceShannons: CKB });
    expect(decideClose(spendable, POLICY, AFTER_IDLE_MS)).toEqual({
      refuse: "RECYCLE_USER_BALANCE_SPENDABLE",
    });
  });

  it("refuses a channel with a payment in flight", async () => {
    const pending = await channel({ pendingPaymentHash: `0x${"9f".repeat(32)}` });
    const received = await channel({ receivedTlcShannons: CKB });
    for (const inFlight of [pending, received]) {
      expect(decideClose(inFlight, POLICY, AFTER_IDLE_MS)).toEqual({
        refuse: "RECYCLE_PAYMENT_IN_FLIGHT",
      });
    }
  });

  it("refuses service, public, two-way, opened-by-us and channels not ready", async () => {
    const notUser = [
      await service("ChannelReady", 0n),
      await channel({ isPublic: true }),
      await channel({ isOneWay: false }),
      await channel({ isAcceptor: false, pubkey: FAKE_OTHER_PEER_PUBKEY }),
      await channel({ isUdt: true }),
    ];
    for (const other of notUser) {
      expect(decideClose(other, POLICY, AFTER_IDLE_MS)).toEqual({
        refuse: "RECYCLE_NOT_USER_CHANNEL",
      });
    }
    const shutting = await channel({ state: "ShuttingDown" });
    expect(decideClose(shutting, POLICY, AFTER_IDLE_MS)).toEqual({ refuse: "RECYCLE_NOT_READY" });
  });
});

describe("createChannelRecycler: closing", () => {
  it("closes only the spent channel, cooperatively, never with force", async () => {
    const spent = await channel();
    const spendable = await channel({ idByte: "12", remoteBalanceShannons: 200n * CKB });
    const closed = await channel({ flags: ["COOPERATIVE"] });
    const { recycler, shutdowns } = setup({
      lists: [[spent, spendable, await service("ChannelReady", 5000n * CKB)], [closed]],
    });
    const report = await recycler.run();
    expect(shutdowns).toEqual([{ channel_id: spent.channel_id, fee_rate: 1000n }]);
    expect(shutdowns[0]).not.toHaveProperty("force");
    expect(report.closes.closed).toBe(1);
  });

  it("reports a close that ends without COOPERATIVE as closedNotCooperative", async () => {
    const forced = await channel({ flags: [] });
    const { recycler } = setup({ lists: [[await channel()], [forced]] });
    expect((await recycler.run()).closes.closedNotCooperative).toBe(1);
  });

  it("reports a close still under way at the deadline as closing", async () => {
    const shutting = await channel({ state: "ShuttingDown" });
    const { recycler } = setup({ lists: [[await channel()], [shutting]] });
    expect((await recycler.run()).closes.closing).toBe(1);
  });

  it("polls after a lost shutdown reply and counts a node refusal", async () => {
    const lost = setup({
      lists: [[await channel()], [await channel({ flags: ["COOPERATIVE"] })]],
      shutdownError: new FiberRpcError("RPC_TIMEOUT", "no reply"),
    });
    expect((await lost.recycler.run()).closes.closed).toBe(1);
    const refused = setup({
      lists: [[await channel()]],
      shutdownError: new FiberRpcError("RPC_ERROR", "refused"),
    });
    expect((await refused.recycler.run()).closes.refusedByNode).toBe(1);
    expect(refused.shutdowns).toHaveLength(1);
  });

  it("reports the node read status when the channels cannot be read", async () => {
    const { recycler, shutdowns } = setup({
      lists: [new FiberRpcError("RPC_TIMEOUT", "no reply")],
    });
    expect(await recycler.run()).toMatchObject({ node: "unknown", refill: null });
    expect(shutdowns).toEqual([]);
  });
});

describe("createChannelRecycler: refill", () => {
  it("opens a public channel to the service when float is at or below the minimum", async () => {
    const low = await service("ChannelReady", 1000n * CKB);
    const { recycler, opens } = setup({ lists: [[low]] });
    expect((await recycler.run()).refill).toBe("requested");
    expect(opens).toEqual([
      {
        pubkey: FAKE_SERVICE_PUBKEY,
        funding_amount: 2000n * CKB,
        public: true,
        tlc_fee_proportional_millionths: 100_000n,
      },
    ]);
  });

  it("does not open when float is above the minimum, or refill is off", async () => {
    const high = setup({ lists: [[await service("ChannelReady", 1001n * CKB)]] });
    expect((await high.recycler.run()).refill).toBe("notNeeded");
    const off = setup({
      lists: [[await service("ChannelReady", 0n)]],
      policy: REFILL_OFF_POLICY,
    });
    expect((await off.recycler.run()).refill).toBe("off");
    expect([...high.opens, ...off.opens]).toEqual([]);
  });

  it("never opens twice: concurrent runs share a pass, and an opening blocks another", async () => {
    const low = await service("ChannelReady", 0n);
    const { recycler, opens } = setup({ lists: [[low], [low]] });
    const [first, second] = await Promise.all([recycler.run(), recycler.run()]);
    expect(first).toBe(second);
    expect((await recycler.run()).refill).toBe("coolingDown");
    expect(opens).toHaveLength(1);
    const opening = setup({
      lists: [[low, await service("AwaitingChannelReady", 2000n * CKB)]],
    });
    expect((await opening.recycler.run()).refill).toBe("opening");
    expect(opening.opens).toEqual([]);
  });

  it("answers unconfirmed for a lost open reply and refusedByNode for a refusal", async () => {
    const low = await service("ChannelReady", 0n);
    const lost = setup({ lists: [[low]], openError: new FiberRpcError("RPC_TIMEOUT", "lost") });
    expect((await lost.recycler.run()).refill).toBe("unconfirmed");
    expect((await lost.recycler.run()).refill).toBe("coolingDown");
    const refused = setup({ lists: [[low]], openError: new FiberRpcError("RPC_ERROR", "no") });
    expect((await refused.recycler.run()).refill).toBe("refusedByNode");
    expect((await refused.recycler.run()).refill).toBe("refusedByNode");
    expect(refused.opens).toHaveLength(2);
  });

  it("refuses to open without a ready service channel to copy the commission from", async () => {
    const { recycler, opens } = setup({ lists: [[await service("Closed", 0n)]] });
    expect((await recycler.run()).refill).toBe("feeRateUnknown");
    expect(opens).toEqual([]);
  });
});

describe("createChannelRecycler: state and stop", () => {
  it("keeps the last report, and a stopped recycler asks for no close", async () => {
    const { recycler, shutdowns } = setup({ lists: [[await channel()]] });
    expect(recycler.state()).toEqual({ isRunning: false, lastReport: null, lastRunAtMs: null });
    recycler.stop();
    const report = await recycler.run();
    expect(report).toMatchObject({ node: "fresh", refill: null });
    expect(shutdowns).toEqual([]);
    expect(recycler.state().lastReport).toBe(report);
  });
});

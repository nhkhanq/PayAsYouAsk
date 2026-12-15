import { describe, expect, it } from "vitest";
import { createExternalFundingOps } from "#src/external-funding.ts";
import { createFiberClient } from "#src/fiber-rpc-client.ts";
import { createFiberJsTransport } from "#src/fiber-js-transport.ts";
import { channelJson, fakeNode, type FakeHandler } from "#test/fixtures/fake-fiber-js.ts";
import {
  FIXTURE_WALLET_CELL_DEPS,
  FIXTURE_WALLET_LOCK,
  OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK,
  SUBMIT_SIGNED_FUNDING_TX_OK,
} from "#test/fixtures/fnn-0-10-1.ts";
import { FiberRpcError } from "#src/rpc-error.ts";

const RESELLER = "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03";
const OTHER_PEER = `02${"bb".repeat(32)}`;
const RESELLER_ADDRESS = "/dns4/bob/tcp/8228/ws/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa";
const OPENED = OPEN_CHANNEL_WITH_EXTERNAL_FUNDING_OK.reply.result;
const CHANNEL_ID = OPENED.channel_id;
const UNSIGNED = OPENED.unsigned_funding_tx;
const FUNDING_TX = SUBMIT_SIGNED_FUNDING_TX_OK.reply.result.funding_tx_hash;
const WITNESSES = [`0x${"ab".repeat(40)}`, "0x"];
const INTERVALS = { pollIntervalMs: 1, openTimeoutMs: 20, payTimeoutMs: 20, closeTimeoutMs: 20 };
const INPUT = {
  peerPubkey: RESELLER,
  peerAddress: RESELLER_ADDRESS,
  fundingShannons: 20_000_000_000n,
  minFundingShannons: 20_000_000_000n,
  walletLock: FIXTURE_WALLET_LOCK,
  walletCellDeps: FIXTURE_WALLET_CELL_DEPS,
  fundingFeeRate: 3000n,
};
const bidirectional = { is_one_way: false, pubkey: RESELLER };

function setup(handlers: Readonly<Record<string, FakeHandler>>) {
  const node = fakeNode(handlers);
  const ops = createExternalFundingOps({
    client: createFiberClient(createFiberJsTransport({ node })),
    intervals: INTERVALS,
  });
  const callsTo = (name: string) => node.calls.filter((call) => call.name === name);
  return { node, ops, callsTo };
}

function rpcError(message: string): never {
  throw new Error(message);
}

function listing(...channels: readonly unknown[]): FakeHandler {
  return () => ({ channels });
}

function openHandlers(overrides: Readonly<Record<string, FakeHandler>> = {}) {
  return {
    ["list_channels"]: listing(),
    ["connect_peer"]: () => null,
    ["abandon_channel"]: () => null,
    ["open_channel_with_external_funding"]: () => OPENED,
    ...overrides,
  };
}

describe("openForExternalFunding", () => {
  it("refuses a funding below the minimum with no call to the node", async () => {
    const { ops, node } = setup(openHandlers());
    const result = await ops.openForExternalFunding({ ...INPUT, fundingShannons: 1n });
    expect(result).toEqual({ refuse: "OPEN_BELOW_MINIMUM" });
    expect(node.calls).toEqual([]);
  });

  it("abandons only this node's stale bidirectional openings to the same peer", async () => {
    const id = (byte: string) => `0x${byte.repeat(32)}`;
    const { ops, callsTo } = setup(
      openHandlers({
        ["list_channels"]: listing(
          channelJson(id("01"), "NegotiatingFunding", bidirectional),
          channelJson(id("02"), "CollaboratingFundingTx", bidirectional),
          channelJson(id("03"), "SigningCommitment", bidirectional),
          channelJson(id("04"), "NegotiatingFunding", { pubkey: RESELLER }),
          channelJson(id("05"), "AwaitingChannelReady", bidirectional),
          channelJson(id("06"), "ChannelReady", bidirectional),
          channelJson(id("07"), "NegotiatingFunding", { ...bidirectional, is_acceptor: true }),
          channelJson(id("08"), "NegotiatingFunding", { ...bidirectional, pubkey: OTHER_PEER }),
        ),
      }),
    );
    await ops.openForExternalFunding(INPUT);
    expect(callsTo("list_channels")[0]?.args).toEqual([{ pubkey: RESELLER, only_pending: true }]);
    expect(callsTo("abandon_channel").map((call) => call.args[0])).toEqual([
      { channel_id: id("01") },
      { channel_id: id("02") },
      { channel_id: id("03") },
    ]);
  });

  it("opens private, funded and closed to the wallet lock, without one_way", async () => {
    const { ops, callsTo } = setup(openHandlers());
    const result = await ops.openForExternalFunding(INPUT);
    expect(result).toEqual({ opened: { channelId: CHANNEL_ID, unsignedFundingTx: UNSIGNED } });
    expect(callsTo("connect_peer")[0]?.args).toEqual([{ address: RESELLER_ADDRESS }]);
    expect(callsTo("open_channel_with_external_funding")[0]?.args).toEqual([
      {
        pubkey: RESELLER,
        funding_amount: "0x4a817c800",
        public: false,
        shutdown_script: FIXTURE_WALLET_LOCK,
        funding_lock_script: FIXTURE_WALLET_LOCK,
        funding_lock_script_cell_deps: FIXTURE_WALLET_CELL_DEPS,
        funding_fee_rate: "0xbb8",
      },
    ]);
    expect(JSON.stringify(callsTo("open_channel_with_external_funding"))).not.toContain("one_way");
  });

  it("retries a refused open, at most three attempts, then rethrows RPC_ERROR", async () => {
    const { ops, callsTo } = setup(
      openHandlers({ ["open_channel_with_external_funding"]: () => rpcError("TxAbort") }),
    );
    const error: unknown = await ops.openForExternalFunding(INPUT).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RPC_ERROR" });
    expect(callsTo("open_channel_with_external_funding")).toHaveLength(3);
  });

  it("waits longer while the peer has not finished its Init, then opens", async () => {
    let opens = 0;
    const { ops, callsTo } = setup(
      openHandlers({
        ["open_channel_with_external_funding"]: () =>
          ++opens <= 5
            ? rpcError("Peer's feature not found, waiting for peer to send Init message")
            : OPENED,
      }),
    );
    expect(await ops.openForExternalFunding(INPUT)).toHaveProperty("opened");
    expect(callsTo("open_channel_with_external_funding")).toHaveLength(6);
  });

  it("opens on the second attempt after one refusal", async () => {
    let opens = 0;
    const { ops } = setup(
      openHandlers({
        ["open_channel_with_external_funding"]: () => (++opens === 1 ? rpcError("lag") : OPENED),
      }),
    );
    expect(await ops.openForExternalFunding(INPUT)).toHaveProperty("opened");
  });

  it("rethrows a network error at once, without retrying", async () => {
    const { ops, callsTo } = setup(
      openHandlers({
        ["open_channel_with_external_funding"]: () => {
          throw new FiberRpcError("RPC_NETWORK", "no route to the node");
        },
      }),
    );
    const error: unknown = await ops.openForExternalFunding(INPUT).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "RPC_NETWORK" });
    expect(callsTo("open_channel_with_external_funding")).toHaveLength(1);
  });
});

describe("submitFunding", () => {
  const submitInput = { channelId: CHANNEL_ID, unsignedFundingTx: UNSIGNED, witnesses: WITNESSES };

  function submitHandlers(
    stateName: string,
    overrides: Readonly<Record<string, FakeHandler>> = {},
  ) {
    return {
      ["submit_signed_funding_tx"]: () => SUBMIT_SIGNED_FUNDING_TX_OK.reply.result,
      ["list_channels"]: listing(channelJson(CHANNEL_ID, stateName, bidirectional)),
      ...overrides,
    };
  }

  it("sends every field of the unsigned transaction unchanged but the witnesses", async () => {
    const { ops, callsTo } = setup(submitHandlers("ChannelReady"));
    await ops.submitFunding(submitInput);
    const [sent] = callsTo("submit_signed_funding_tx")[0]?.args ?? [];
    expect(sent).toEqual({
      channel_id: CHANNEL_ID,
      signed_funding_tx: { ...UNSIGNED, witnesses: WITNESSES },
    });
  });

  it.each([[[]], [["0x", "0x"]]])(
    "refuses witnesses %o with FUNDING_WITNESSES_MISSING and submits nothing",
    async (witnesses) => {
      const { ops, node } = setup(submitHandlers("ChannelReady"));
      const result = await ops.submitFunding({ ...submitInput, witnesses });
      expect(result).toEqual({ refuse: "FUNDING_WITNESSES_MISSING" });
      expect(node.calls).toEqual([]);
    },
  );

  it("returns the funding transaction hash once submitted, without polling", async () => {
    const { ops, callsTo } = setup(submitHandlers("NegotiatingFunding"));
    const result = await ops.submitFunding(submitInput);
    expect(result).toEqual({ submitted: { fundingTxHash: FUNDING_TX } });
    expect(callsTo("list_channels")).toEqual([]);
  });

  it("treats a lost submit reply as submitted but unconfirmed, and submits once", async () => {
    const { ops, callsTo } = setup(
      submitHandlers("ChannelReady", {
        ["submit_signed_funding_tx"]: () => {
          throw new FiberRpcError("RPC_NETWORK", "reply lost");
        },
      }),
    );
    expect(await ops.submitFunding(submitInput)).toEqual({
      submitted: { fundingTxHash: undefined },
    });
    expect(callsTo("submit_signed_funding_tx")).toHaveLength(1);
  });

  it("treats a refusal while the opening is still listed as unconfirmed", async () => {
    const { ops } = setup(
      submitHandlers("NegotiatingFunding", {
        ["submit_signed_funding_tx"]: () => rpcError("busy"),
      }),
    );
    expect(await ops.submitFunding(submitInput)).toEqual({
      submitted: { fundingTxHash: undefined },
    });
  });

  it("treats a refusal followed by a failed listing as submitted, not a throw", async () => {
    const { ops } = setup({
      ["submit_signed_funding_tx"]: () => rpcError("busy"),
      ["list_channels"]: () => rpcError("Channel actor busy"),
    });
    expect(await ops.submitFunding(submitInput)).toEqual({
      submitted: { fundingTxHash: undefined },
    });
  });

  it("ends as FUNDING_REJECTED when the node refuses and the opening is gone", async () => {
    const { ops, callsTo } = setup({
      ["submit_signed_funding_tx"]: () => rpcError("channel not found"),
      ["list_channels"]: listing(),
    });
    expect(await ops.submitFunding(submitInput)).toEqual({ refuse: "FUNDING_REJECTED" });
    expect(callsTo("submit_signed_funding_tx")).toHaveLength(1);
  });
});

describe("waitForFunding", () => {
  const listed = (stateName: string) => ({
    ["list_channels"]: listing(channelJson(CHANNEL_ID, stateName, bidirectional)),
  });

  it("reaches on ChannelReady and polls the closed-inclusive listing", async () => {
    const { ops, callsTo } = setup(listed("ChannelReady"));
    expect(await ops.waitForFunding(CHANNEL_ID)).toMatchObject({ outcome: "reached" });
    expect(callsTo("list_channels")[0]?.args).toEqual([{ include_closed: true }]);
  });

  it("fails on Closed", async () => {
    expect(await setup(listed("Closed")).ops.waitForFunding(CHANNEL_ID)).toMatchObject({
      outcome: "failed",
    });
  });

  it("times out, neither reached nor failed, while AwaitingChannelReady", async () => {
    const result = await setup(listed("AwaitingChannelReady")).ops.waitForFunding(CHANNEL_ID);
    expect(result.outcome).toBe("timeout");
  });

  it("keeps polling through a failed listing and never submits", async () => {
    let lists = 0;
    const { ops, callsTo } = setup({
      ["list_channels"]: () => {
        if (++lists === 1) throw new Error("Channel actor busy");
        return { channels: [channelJson(CHANNEL_ID, "ChannelReady", bidirectional)] };
      },
    });
    expect(await ops.waitForFunding(CHANNEL_ID)).toMatchObject({ outcome: "reached" });
    expect(callsTo("submit_signed_funding_tx")).toEqual([]);
  });
});

describe("abandonOpening", () => {
  function abandonHandlers(listed: FakeHandler, abandon: FakeHandler = () => null) {
    return { ["abandon_channel"]: abandon, ["list_channels"]: listed };
  }

  it("reaches when the opening vanishes from the closed-inclusive listing", async () => {
    const { ops, callsTo } = setup(abandonHandlers(listing()));
    expect(await ops.abandonOpening(CHANNEL_ID)).toMatchObject({ outcome: "reached" });
    expect(callsTo("abandon_channel")[0]?.args).toEqual([{ channel_id: CHANNEL_ID }]);
    expect(callsTo("list_channels")[0]?.args).toEqual([{ include_closed: true }]);
  });

  it("reaches when the opening is listed Closed with a failure detail", async () => {
    const closed = { ...bidirectional, failure_detail: "abandoned" };
    const { ops } = setup(abandonHandlers(listing(channelJson(CHANNEL_ID, "Closed", closed))));
    expect(await ops.abandonOpening(CHANNEL_ID)).toMatchObject({ outcome: "reached" });
  });

  it.each(["AwaitingChannelReady", "ChannelReady"])(
    "fails when the channel is %s: the funding went through",
    async (stateName) => {
      const listed = listing(channelJson(CHANNEL_ID, stateName, bidirectional));
      const { ops } = setup(abandonHandlers(listed));
      expect(await ops.abandonOpening(CHANNEL_ID)).toMatchObject({ outcome: "failed" });
    },
  );

  it("times out, neither reached nor failed, while still NegotiatingFunding", async () => {
    const listed = listing(channelJson(CHANNEL_ID, "NegotiatingFunding", bidirectional));
    const { ops } = setup(abandonHandlers(listed));
    expect(await ops.abandonOpening(CHANNEL_ID)).toMatchObject({ outcome: "timeout" });
  });

  it("still checks the listing after abandon_channel answers RPC_ERROR", async () => {
    const { ops } = setup(abandonHandlers(listing(), () => rpcError("channel not found")));
    expect(await ops.abandonOpening(CHANNEL_ID)).toMatchObject({ outcome: "reached" });
  });
});

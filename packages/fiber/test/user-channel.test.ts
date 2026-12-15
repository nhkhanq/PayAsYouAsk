import { describe, expect, it } from "vitest";
import { createFiberClient } from "#src/fiber-rpc-client.ts";
import { createFiberJsTransport } from "#src/fiber-js-transport.ts";
import { channelJson, fakeNode, type FakeHandler } from "#test/fixtures/fake-fiber-js.ts";
import {
  BUILD_ROUTER_NO_PATH,
  GET_PAYMENT_FAILED,
  GET_PAYMENT_SUCCESS,
  NEW_INVOICE_SHA256,
  NODE_INFO,
  PARSE_INVOICE_SHA256,
  SEND_PAYMENT_DRY_RUN,
  SEND_PAYMENT_NO_PATH,
} from "#test/fixtures/fnn-0-10-1.ts";
import { FiberRpcError } from "#src/rpc-error.ts";
import { createUserChannelOps, maxFeeShannons, type PayQuote } from "#src/user-channel.ts";

const INVOICE = NEW_INVOICE_SHA256.reply.result.invoice_address;
const INVOICE_HASH = NEW_INVOICE_SHA256.reply.result.invoice.data.payment_hash;
const NOW_MS = Number(BigInt(NEW_INVOICE_SHA256.reply.result.invoice.data.timestamp)) + 1000;
const SERVICE = NODE_INFO.reply.result.pubkey;
const RESELLER = "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03";
const RESELLER_ADDRESS = "/dns4/bob/tcp/8228/ws/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa";
const AMOUNT_SHANNONS = 100_000_000n;
const CAP_150_SHANNONS = 15_000_000n;
const QUOTE: PayQuote = {
  amountShannons: AMOUNT_SHANNONS,
  payeePublicKey: SERVICE,
  currency: "Fibd",
  routingFeeShannons: 100_000n,
};
const OLD_ID = `0x${"11".repeat(32)}`;
const NEW_ID = `0x${"22".repeat(32)}`;
const TEMP_ID = `0x${"5a".repeat(32)}`;
const CLOSE_SCRIPT = {
  code_hash: "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
  hash_type: "type",
  args: "0xf949a9cc83edefcd580eb3f0f3bae187c4d008db",
} as const;
const CLOSING_TX = `0x${"e3".repeat(32)}`;
const COOPERATIVE_CLOSE = {
  state: { state_name: "Closed", state_flags: ["COOPERATIVE"] },
  shutdown_transaction_hash: CLOSING_TX,
};
const FORCED_CLOSE = {
  state: {
    state_name: "Closed",
    state_flags: ["UNCOOPERATIVE_REMOTE", "WAITING_ONCHAIN_SETTLEMENT"],
  },
};
const INTERVALS = { pollIntervalMs: 1, openTimeoutMs: 30, payTimeoutMs: 30, closeTimeoutMs: 30 };

function dryRun(feeShannons: bigint): unknown {
  return { ...SEND_PAYMENT_DRY_RUN.reply.result, fee: `0x${feeShannons.toString(16)}` };
}

function setup(handlers: Readonly<Record<string, FakeHandler>>) {
  const node = fakeNode(handlers);
  const lines: string[] = [];
  const ops = createUserChannelOps({
    client: createFiberClient(createFiberJsTransport({ node })),
    intervals: INTERVALS,
    logger: (line) => lines.push(line),
    nowMs: () => NOW_MS,
  });
  const sends = () => node.calls.filter((call) => call.name === "send_payment");
  return { node, ops, lines, sends };
}

function payHandlers(overrides: Readonly<Record<string, FakeHandler>> = {}) {
  return {
    ["parse_invoice"]: () => PARSE_INVOICE_SHA256.reply.result,
    ["send_payment"]: (params: Readonly<Record<string, unknown>>) =>
      params.dry_run === true
        ? dryRun(QUOTE.routingFeeShannons)
        : SEND_PAYMENT_DRY_RUN.reply.result,
    ["get_payment"]: () => GET_PAYMENT_SUCCESS.reply.result,
    ...overrides,
  };
}

function rpcError(message: string): never {
  throw new Error(message);
}

describe("maxFeeShannons", () => {
  it("floors amount times rate per thousand and refuses a rate outside 1..1000", () => {
    expect(maxFeeShannons(AMOUNT_SHANNONS, 150n)).toBe(CAP_150_SHANNONS);
    expect(maxFeeShannons(999n, 150n)).toBe(149n);
    expect(() => maxFeeShannons(1n, 0n)).toThrow(RangeError);
    expect(() => maxFeeShannons(1n, 1001n)).toThrow(RangeError);
  });
});

describe("pay", () => {
  it("refuses a fee one shannon above the cap before any call to the node", async () => {
    const { ops, node } = setup(payHandlers());
    const result = await ops.pay({
      invoice: INVOICE,
      quote: { ...QUOTE, routingFeeShannons: CAP_150_SHANNONS + 1n },
      maxFeeRatePerThousand: 150n,
    });
    expect(result).toEqual({ refuse: "PAY_FEE_ABOVE_CAP" });
    expect(node.calls).toEqual([]);
  });

  it("accepts a fee equal to the cap", async () => {
    const quote = { ...QUOTE, routingFeeShannons: CAP_150_SHANNONS };
    const { ops } = setup(payHandlers());
    const result = await ops.pay({ invoice: INVOICE, quote, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({ outcome: "reached" });
  });

  it.each([
    ["INVOICE_AMOUNT_MISMATCH", { amountShannons: AMOUNT_SHANNONS + 1n }, NOW_MS],
    ["INVOICE_PAYEE_MISMATCH", { payeePublicKey: RESELLER }, NOW_MS],
    ["INVOICE_EXPIRED", {}, NOW_MS + 3_600_000],
  ])("refuses %s before any send_payment", async (code, change, nowMs) => {
    const node = fakeNode(payHandlers());
    const ops = createUserChannelOps({
      client: createFiberClient(createFiberJsTransport({ node })),
      intervals: INTERVALS,
      nowMs: () => nowMs,
    });
    const quote = { ...QUOTE, ...change };
    const result = await ops.pay({ invoice: INVOICE, quote, maxFeeRatePerThousand: 150n });
    expect(result).toEqual({ refuse: code });
    expect(node.calls.map((call) => call.name)).toEqual(["parse_invoice"]);
  });

  it("refuses when the dry run's fee is above the quoted fee, without a real send", async () => {
    const { ops, sends } = setup(
      payHandlers({ ["send_payment"]: () => dryRun(QUOTE.routingFeeShannons + 1n) }),
    );
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toEqual({ refuse: "PAY_FEE_ABOVE_QUOTE" });
    expect(sends().map((call) => call.args[0])).toEqual([
      { invoice: INVOICE, max_fee_rate: "0x96", dry_run: true },
    ]);
  });

  it.each(["dry run", "send"])("waits, not fails, when the %s finds no path", async (step) => {
    const noPath = SEND_PAYMENT_NO_PATH.reply.error.message;
    const { ops } = setup(
      payHandlers({
        ["send_payment"]: (params) =>
          step === "dry run" || params.dry_run !== true
            ? rpcError(noPath)
            : dryRun(QUOTE.routingFeeShannons),
      }),
    );
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toEqual({ wait: "PAY_NO_ROUTE_YET", paymentHash: INVOICE_HASH });
  });

  it("sends max_fee_rate 150 as 0x96 through send_payment only, dry run first", async () => {
    const { ops, node } = setup(payHandlers());
    await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    const names = node.calls.map((call) => call.name);
    expect(names.slice(0, 3)).toEqual(["parse_invoice", "send_payment", "send_payment"]);
    expect(names).not.toContain("send_payment_with_router");
    expect(node.calls[2]?.args).toEqual([{ invoice: INVOICE, max_fee_rate: "0x96" }]);
    expect(JSON.stringify(node.calls)).not.toContain("max_fee_amount");
  });

  it("reports Success as reached with the fee and the hash it polled", async () => {
    const { ops, node } = setup(payHandlers());
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect("outcome" in result && result.lastObserved?.fee).toBe(0n);
    expect(node.calls.at(-1)).toEqual({
      name: "get_payment",
      args: [{ payment_hash: INVOICE_HASH }],
    });
  });

  it("reports Failed as failed with its error", async () => {
    const { ops } = setup(payHandlers({ ["get_payment"]: () => GET_PAYMENT_FAILED.reply.result }));
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({
      outcome: "failed",
      lastObserved: { failed_error: "PaymentFailed" },
    });
  });

  it("reports a payment stuck Inflight as timeout, neither paid nor failed", async () => {
    const inflight = { ...GET_PAYMENT_FAILED.reply.result, status: "Inflight", failed_error: null };
    const { ops } = setup(payHandlers({ ["get_payment"]: () => inflight }));
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({ outcome: "timeout", paymentHash: INVOICE_HASH });
  });

  it("polls after a send whose outcome is unknown and finds Success", async () => {
    const { ops, sends } = setup(
      payHandlers({
        ["send_payment"]: (params) =>
          params.dry_run === true
            ? dryRun(QUOTE.routingFeeShannons)
            : rpcError("Fiber worker failed"),
      }),
    );
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({ outcome: "reached" });
    expect(sends()).toHaveLength(2);
  });

  it("polls the same hash after any other send error and never sends again", async () => {
    const { ops, sends } = setup(
      payHandlers({
        ["send_payment"]: (params) =>
          params.dry_run === true ? dryRun(QUOTE.routingFeeShannons) : rpcError("Invalid invoice"),
      }),
    );
    const result = await ops.pay({ invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n });
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(sends()).toHaveLength(2);
  });

  it("waitForPayment stops polling when its signal aborts", async () => {
    const inflight = { ...GET_PAYMENT_FAILED.reply.result, status: "Inflight", failed_error: null };
    const { ops, node } = setup(payHandlers({ ["get_payment"]: () => inflight }));
    const controller = new AbortController();
    const waiting = ops.waitForPayment(INVOICE_HASH, { signal: controller.signal });
    controller.abort(new Error("stopped"));
    await expect(waiting).rejects.toThrow("stopped");
    const polls = node.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(node.calls).toHaveLength(polls);
  });

  it("waitForPayment polls the same hash and never sends again", async () => {
    let reads = 0;
    const { ops, sends } = setup(
      payHandlers({
        ["get_payment"]: () =>
          ++reads < 3 ? rpcError("Payment session not found") : GET_PAYMENT_SUCCESS.reply.result,
      }),
    );
    const result = await ops.waitForPayment(INVOICE_HASH);
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(sends()).toEqual([]);
  });
});

describe("pay on a pinned route", () => {
  const OUTPOINT = `0x${"91".repeat(32)}00000000`;
  const ROUTE = {
    hops: [{ pubkey: RESELLER }, { pubkey: SERVICE, channel_outpoint: OUTPOINT }],
    finalTlcExpiryDeltaMs: 14_400_000n,
  };
  const hop = (target: string, amount: bigint) => ({
    target,
    channel_outpoint: OUTPOINT,
    amount_received: `0x${amount.toString(16)}`,
    incoming_tlc_expiry: "0x5265c00",
  });
  const routed = (feeShannons: bigint) => ({
    router_hops: [hop(RESELLER, AMOUNT_SHANNONS + feeShannons), hop(SERVICE, AMOUNT_SHANNONS)],
  });
  const pinnedInput = { invoice: INVOICE, quote: QUOTE, maxFeeRatePerThousand: 150n, route: ROUTE };

  it("builds the route with the final expiry, sends on it once, and polls", async () => {
    const { ops, node, sends } = setup(
      payHandlers({
        ["build_router"]: () => routed(QUOTE.routingFeeShannons),
        ["send_payment_with_router"]: () => SEND_PAYMENT_DRY_RUN.reply.result,
      }),
    );
    const result = await ops.pay(pinnedInput);
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(node.calls[1]?.args).toEqual([
      { amount: "0x5f5e100", hops_info: ROUTE.hops, final_tlc_expiry_delta: "0xdbba00" },
    ]);
    expect(node.calls.filter((call) => call.name === "send_payment_with_router")).toHaveLength(1);
    expect(sends()).toHaveLength(0);
  });

  it("refuses a route whose fee is above the quote, without sending", async () => {
    const { ops, node } = setup(
      payHandlers({ ["build_router"]: () => routed(QUOTE.routingFeeShannons + 1n) }),
    );
    expect(await ops.pay(pinnedInput)).toEqual({ refuse: "PAY_FEE_ABOVE_QUOTE" });
    expect(node.calls.map((call) => call.name)).not.toContain("send_payment_with_router");
  });

  it("sends again on fnn's default expiry when the hop refuses the final expiry", async () => {
    const tooSmall = "route hop incoming_tlc_expiry is too small";
    let sent = 0;
    const { ops, node } = setup(
      payHandlers({
        ["build_router"]: () => routed(QUOTE.routingFeeShannons),
        ["send_payment_with_router"]: () => {
          sent += 1;
          return sent === 1 ? rpcError(tooSmall) : SEND_PAYMENT_DRY_RUN.reply.result;
        },
      }),
    );
    const result = await ops.pay(pinnedInput);
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(sent).toBe(2);
    const builds = node.calls.filter((call) => call.name === "build_router");
    expect(builds.map((call) => call.args[0])).toEqual([
      { amount: "0x5f5e100", hops_info: ROUTE.hops, final_tlc_expiry_delta: "0xdbba00" },
      { amount: "0x5f5e100", hops_info: ROUTE.hops },
    ]);
  });

  it("sends unpinned, capped by the given rate, when the route's fee is above fnn's router cap", async () => {
    const commission = AMOUNT_SHANNONS / 10n;
    const quote = { ...QUOTE, routingFeeShannons: commission };
    const { ops, node, sends } = setup(
      payHandlers({
        ["build_router"]: () => routed(commission),
        ["send_payment"]: (params) =>
          params.dry_run === true ? dryRun(commission) : SEND_PAYMENT_DRY_RUN.reply.result,
      }),
    );
    const result = await ops.pay({ ...pinnedInput, quote });
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(node.calls.map((call) => call.name)).not.toContain("send_payment_with_router");
    expect(sends()).toHaveLength(2);
    expect(sends()[1]?.args[0]).toMatchObject({ max_fee_rate: "0x96" });
  });

  it("sends unpinned when fnn refuses the pinned route's fee", async () => {
    const { ops, sends } = setup(
      payHandlers({
        ["build_router"]: () => routed(QUOTE.routingFeeShannons),
        ["send_payment_with_router"]: () =>
          rpcError("Send payment error: max_fee_amount is too low for selected route"),
        ["send_payment"]: (params) =>
          params.dry_run === true
            ? dryRun(QUOTE.routingFeeShannons)
            : SEND_PAYMENT_DRY_RUN.reply.result,
      }),
    );
    const result = await ops.pay(pinnedInput);
    expect(result).toMatchObject({ outcome: "reached", paymentHash: INVOICE_HASH });
    expect(sends()).toHaveLength(2);
  });

  it("waits, without polling, when the pinned send is refused for another reason", async () => {
    const { ops, node } = setup(
      payHandlers({
        ["build_router"]: () => routed(QUOTE.routingFeeShannons),
        ["send_payment_with_router"]: () => rpcError("Send payment error: channel not ready"),
      }),
    );
    const result = await ops.pay(pinnedInput);
    expect(result).toEqual({ wait: "PAY_NO_ROUTE_YET", paymentHash: INVOICE_HASH });
    expect(node.calls.map((call) => call.name)).not.toContain("get_payment");
  });

  it("builds again with fnn's default expiry, then waits when no route exists", async () => {
    const { ops, node } = setup(
      payHandlers({ ["build_router"]: () => rpcError(BUILD_ROUTER_NO_PATH.reply.error.message) }),
    );
    const result = await ops.pay(pinnedInput);
    expect(result).toEqual({ wait: "PAY_NO_ROUTE_YET", paymentHash: INVOICE_HASH });
    const builds = node.calls.filter((call) => call.name === "build_router");
    expect(builds.map((call) => call.args)).toEqual([
      [{ amount: "0x5f5e100", hops_info: ROUTE.hops, final_tlc_expiry_delta: "0xdbba00" }],
      [{ amount: "0x5f5e100", hops_info: ROUTE.hops }],
    ]);
  });
});

describe("openOneWayChannel", () => {
  const input = {
    resellerPubkey: RESELLER,
    resellerAddress: RESELLER_ADDRESS,
    fundingShannons: 50_000_000_000n,
    minFundingShannons: 50_000_000_000n,
  };

  function openHandlers(newChannel: () => unknown) {
    let lists = 0;
    return {
      ["list_channels"]: () => ({
        channels: [channelJson(OLD_ID, "Closed"), ...(++lists > 1 ? [newChannel()] : [])],
      }),
      ["connect_peer"]: () => null,
      ["open_channel"]: () => ({ temporary_channel_id: TEMP_ID }),
    };
  }

  it("refuses funding below the minimum without a call", async () => {
    const { ops, node } = setup({});
    const result = await ops.openOneWayChannel({ ...input, fundingShannons: 1n });
    expect(result).toEqual({ refuse: "OPEN_BELOW_MINIMUM" });
    expect(node.calls).toEqual([]);
  });

  it("opens one-way and private, then finds the final id, not the temporary one", async () => {
    const { ops, node } = setup(openHandlers(() => channelJson(NEW_ID, "ChannelReady")));
    const result = await ops.openOneWayChannel(input);
    expect(result).toMatchObject({ outcome: "reached", temporaryChannelId: TEMP_ID });
    expect("outcome" in result && result.lastObserved?.channel_id).toBe(NEW_ID);
    expect(node.calls.find((call) => call.name === "connect_peer")?.args).toEqual([
      { address: RESELLER_ADDRESS },
    ]);
    expect(node.calls.find((call) => call.name === "open_channel")?.args).toEqual([
      { pubkey: RESELLER, funding_amount: "0xba43b7400", public: false, one_way: true },
    ]);
  });

  it.each([[{ is_one_way: false }], [{ is_acceptor: true }]])(
    "refuses OPEN_NOT_ONE_WAY for a ready channel with %o",
    async (overrides) => {
      const { ops } = setup(openHandlers(() => channelJson(NEW_ID, "ChannelReady", overrides)));
      const result = await ops.openOneWayChannel(input);
      expect(result).toMatchObject({ refuse: "OPEN_NOT_ONE_WAY" });
    },
  );

  it("retries open_channel refused after connect_peer, then reaches ChannelReady", async () => {
    let opens = 0;
    const handlers = {
      ...openHandlers(() => channelJson(NEW_ID, "ChannelReady")),
      ["open_channel"]: () =>
        ++opens === 1 ? rpcError("peer not ready") : { temporary_channel_id: TEMP_ID },
    };
    const { ops, node } = setup(handlers);
    expect(await ops.openOneWayChannel(input)).toMatchObject({ outcome: "reached" });
    expect(node.calls.filter((call) => call.name === "open_channel")).toHaveLength(2);
  });

  it("gives up after three refused opens and rethrows the refusal", async () => {
    const handlers = {
      ...openHandlers(() => channelJson(NEW_ID, "ChannelReady")),
      ["open_channel"]: () => rpcError("refused"),
    };
    const { ops, node } = setup(handlers);
    const error = await ops.openOneWayChannel(input).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FiberRpcError);
    expect((error as FiberRpcError).code).toBe("RPC_ERROR");
    expect(node.calls.filter((call) => call.name === "open_channel")).toHaveLength(3);
  });

  it("reports Closed as failed and a never-ready channel as timeout", async () => {
    const closed = setup(openHandlers(() => channelJson(NEW_ID, "Closed")));
    expect(await closed.ops.openOneWayChannel(input)).toMatchObject({ outcome: "failed" });
    const pending = setup(openHandlers(() => channelJson(NEW_ID, "AwaitingChannelReady")));
    expect(await pending.ops.openOneWayChannel(input)).toMatchObject({ outcome: "timeout" });
  });
});

describe("closeChannel", () => {
  it("shuts down cooperatively with the close script, never force, to Closed", async () => {
    let lists = 0;
    const { ops, node } = setup({
      ["shutdown_channel"]: () => null,
      ["list_channels"]: () => ({
        channels: [
          ++lists > 2
            ? channelJson(NEW_ID, "Closed", COOPERATIVE_CLOSE)
            : channelJson(NEW_ID, "ShuttingDown"),
        ],
      }),
    });
    const result = await ops.closeChannel({
      channelId: NEW_ID,
      closeScript: CLOSE_SCRIPT,
      feeRate: 1000n,
    });
    expect(result.outcome).toBe("reached");
    expect(result.lastObserved?.shutdown_transaction_hash).toBe(CLOSING_TX);
    const shutdown = node.calls.find((call) => call.name === "shutdown_channel");
    expect(shutdown?.args).toEqual([
      { channel_id: NEW_ID, close_script: CLOSE_SCRIPT, fee_rate: "0x3e8" },
    ]);
    expect(JSON.stringify(node.calls)).not.toContain("force");
  });

  it("reports a forced close as failed: the balance did not go to the close script", async () => {
    const { ops } = setup({
      ["shutdown_channel"]: () => null,
      ["list_channels"]: () => ({
        channels: [channelJson(NEW_ID, "Closed", FORCED_CLOSE)],
      }),
    });
    const result = await ops.closeChannel({ channelId: NEW_ID, closeScript: CLOSE_SCRIPT });
    expect(result.outcome).toBe("failed");
  });

  it("polls after a lost shutdown reply instead of asking again", async () => {
    const { ops, node } = setup({
      ["shutdown_channel"]: () => {
        throw new FiberRpcError("RPC_TIMEOUT", "shutdown_channel: no reply");
      },
      ["list_channels"]: () => ({ channels: [channelJson(NEW_ID, "Closed", COOPERATIVE_CLOSE)] }),
    });
    const result = await ops.closeChannel({ channelId: NEW_ID, closeScript: CLOSE_SCRIPT });
    expect(result.outcome).toBe("reached");
    expect(node.calls.filter((call) => call.name === "shutdown_channel")).toHaveLength(1);
  });

  it("reports a channel ShuttingDown forever as timeout", async () => {
    const { ops } = setup({
      ["shutdown_channel"]: () => null,
      ["list_channels"]: () => ({ channels: [channelJson(NEW_ID, "ShuttingDown")] }),
    });
    const result = await ops.closeChannel({ channelId: NEW_ID, closeScript: CLOSE_SCRIPT });
    expect(result.outcome).toBe("timeout");
    expect(result.outcome).not.toMatch(/reached|failed/);
  });

  it("requires a close script", async () => {
    const { ops, node } = setup({});
    const input = { channelId: NEW_ID } as Parameters<typeof ops.closeChannel>[0];
    await expect(ops.closeChannel(input)).rejects.toThrow(RangeError);
    expect(node.calls).toEqual([]);
  });

  it("waitForClose polls the close without asking for another shutdown", async () => {
    const { ops, node } = setup({
      ["list_channels"]: () => ({ channels: [channelJson(NEW_ID, "Closed", COOPERATIVE_CLOSE)] }),
    });
    const result = await ops.waitForClose(NEW_ID);
    expect(result.outcome).toBe("reached");
    expect(node.calls.map((call) => call.name)).not.toContain("shutdown_channel");
  });

  it("keeps polling the close through a failed channel listing", async () => {
    let lists = 0;
    const { ops } = setup({
      ["shutdown_channel"]: () => null,
      ["list_channels"]: () => {
        if (++lists === 1) throw new Error("Channel actor busy");
        return { channels: [channelJson(NEW_ID, "Closed", COOPERATIVE_CLOSE)] };
      },
    });
    const result = await ops.closeChannel({ channelId: NEW_ID, closeScript: CLOSE_SCRIPT });
    expect(result.outcome).toBe("reached");
  });

  it("surfaces a refused shutdown as RPC_ERROR", async () => {
    const { ops } = setup({ ["shutdown_channel"]: () => rpcError("Channel not found") });
    const error: unknown = await ops
      .closeChannel({ channelId: NEW_ID, closeScript: CLOSE_SCRIPT })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FiberRpcError);
    expect(error).toMatchObject({ code: "RPC_ERROR" });
  });
});

import { FiberRpcError, type Channel } from "@payasyouask/fiber";
import { describe, expect, it, vi } from "vitest";
import {
  assignChannelRoutes,
  createChannelRoutes,
  DEFAULT_HOP_TLC_EXPIRY_DELTA_MS,
  pinnedFinalTlcExpiryDeltaMs,
} from "#src/payments/channel-routes.ts";
import { IMAGE_FINAL_EXPIRY_DELTA_MS } from "#src/media/image-jobs.ts";

const RESELLER = "029d9e867269d6ea0643b035c7e82778c816661aa4a71626547584543b1f18c981";
const OTHER_RESELLER = "03aa9e867269d6ea0643b035c7e82778c816661aa4a71626547584543b1f18c981";

function outpoint(digit: string): string {
  return `0x${digit.repeat(64)}00000000`;
}

function channel(overrides: Partial<Channel> = {}): Channel {
  return {
    channel_id: `0x${"c".repeat(64)}`,
    is_public: true,
    is_acceptor: true,
    is_one_way: false,
    channel_outpoint: outpoint("1"),
    pubkey: RESELLER,
    funding_udt_type_script: undefined,
    state: { state_name: "ChannelReady", state_flags: [] },
    local_balance: 5_000_000_000n,
    offered_tlc_balance: 0n,
    remote_balance: 100_000_000_000n,
    received_tlc_balance: 0n,
    pending_tlcs: [],
    latest_commitment_transaction_hash: undefined,
    created_at: 0n,
    enabled: true,
    tlc_expiry_delta: 14_400_000n,
    tlc_fee_proportional_millionths: 1000n,
    shutdown_transaction_hash: undefined,
    failure_detail: undefined,
    ...overrides,
  };
}

describe("assignChannelRoutes", () => {
  it("puts chat on the channel where the reseller has more and holds on the other", () => {
    const routes = assignChannelRoutes([
      channel({ channel_outpoint: outpoint("1"), remote_balance: 10n }),
      channel({ channel_outpoint: outpoint("2"), remote_balance: 20n }),
    ]);
    expect(routes).toEqual([
      {
        resellerPubkey: RESELLER,
        chatChannelOutpoint: outpoint("2"),
        holdChannelOutpoint: outpoint("1"),
        isShared: false,
      },
    ]);
  });

  it("breaks a balance tie by out point so the answer is stable", () => {
    const a = channel({ channel_outpoint: outpoint("a"), remote_balance: 10n });
    const b = channel({ channel_outpoint: outpoint("b"), remote_balance: 10n });
    const expected = { chatChannelOutpoint: outpoint("a"), holdChannelOutpoint: outpoint("b") };
    expect(assignChannelRoutes([a, b])[0]).toMatchObject(expected);
    expect(assignChannelRoutes([b, a])[0]).toMatchObject(expected);
  });

  it("holds on the second channel of three, never on the chat channel", () => {
    const routes = assignChannelRoutes([
      channel({ channel_outpoint: outpoint("1"), remote_balance: 30n }),
      channel({ channel_outpoint: outpoint("2"), remote_balance: 10n }),
      channel({ channel_outpoint: outpoint("3"), remote_balance: 20n }),
    ]);
    expect(routes[0]).toMatchObject({
      chatChannelOutpoint: outpoint("1"),
      holdChannelOutpoint: outpoint("3"),
      isShared: false,
    });
  });

  it("says when one channel carries both chat and holds", () => {
    expect(assignChannelRoutes([channel()])).toEqual([
      {
        resellerPubkey: RESELLER,
        chatChannelOutpoint: outpoint("1"),
        holdChannelOutpoint: outpoint("1"),
        isShared: true,
      },
    ]);
  });

  const unusable: readonly [string, Partial<Channel>][] = [
    ["not ready", { state: { state_name: "AwaitingChannelReady", state_flags: [] } }],
    ["disabled", { enabled: false }],
    ["private, so a payer cannot name it", { is_public: false }],
    ["without an out point", { channel_outpoint: undefined }],
    [
      "funded with a UDT",
      {
        funding_udt_type_script: {
          code_hash: `0x${"d".repeat(64)}`,
          hash_type: "type",
          args: "0x",
        },
      },
    ],
  ];
  it.each(unusable)("leaves out a channel that is %s", (_, overrides) => {
    const routes = assignChannelRoutes([
      channel({ channel_outpoint: outpoint("1"), remote_balance: 99n, ...overrides }),
      channel({ channel_outpoint: outpoint("2"), remote_balance: 1n }),
    ]);
    expect(routes).toEqual([
      {
        resellerPubkey: RESELLER,
        chatChannelOutpoint: outpoint("2"),
        holdChannelOutpoint: outpoint("2"),
        isShared: true,
      },
    ]);
  });

  it("gives each reseller its own channels, sorted by pubkey", () => {
    const routes = assignChannelRoutes([
      channel({ pubkey: OTHER_RESELLER, channel_outpoint: outpoint("3") }),
      channel({ channel_outpoint: outpoint("1"), remote_balance: 2n }),
      channel({ channel_outpoint: outpoint("2"), remote_balance: 1n }),
    ]);
    expect(routes).toEqual([
      {
        resellerPubkey: RESELLER,
        chatChannelOutpoint: outpoint("1"),
        holdChannelOutpoint: outpoint("2"),
        isShared: false,
      },
      {
        resellerPubkey: OTHER_RESELLER,
        chatChannelOutpoint: outpoint("3"),
        holdChannelOutpoint: outpoint("3"),
        isShared: true,
      },
    ]);
  });

  it("never holds on a channel where the reseller cannot forward one image, sharing chat's", () => {
    const routes = assignChannelRoutes(
      [
        channel({ channel_outpoint: outpoint("1"), remote_balance: 900n }),
        channel({ channel_outpoint: outpoint("2"), remote_balance: 399n }),
      ],
      400n,
    );
    expect(routes[0]).toMatchObject({
      chatChannelOutpoint: outpoint("1"),
      holdChannelOutpoint: outpoint("1"),
      isShared: true,
    });
  });

  it("holds on a channel where the reseller has exactly one image's worth", () => {
    const routes = assignChannelRoutes(
      [
        channel({ channel_outpoint: outpoint("1"), remote_balance: 900n }),
        channel({ channel_outpoint: outpoint("2"), remote_balance: 400n }),
      ],
      400n,
    );
    expect(routes[0]).toMatchObject({
      chatChannelOutpoint: outpoint("1"),
      holdChannelOutpoint: outpoint("2"),
      isShared: false,
    });
  });

  it("returns no route when no channel is usable", () => {
    expect(assignChannelRoutes([])).toEqual([]);
    expect(assignChannelRoutes([channel({ enabled: false })])).toEqual([]);
  });
});

describe("createChannelRoutes", () => {
  function setup(listChannels: () => Promise<readonly Channel[]>) {
    let nowMs = 0;
    const list = vi.fn(listChannels);
    const routes = createChannelRoutes({
      listChannels: list,
      now: () => nowMs,
      maxAgeMs: 10_000,
      minHoldBalanceShannons: () => 400n,
    });
    return {
      routes,
      list,
      advance: (ms: number) => {
        nowMs += ms;
      },
    };
  }

  it("reads the channels once within the cache age and again after it", async () => {
    const { routes, list, advance } = setup(() => Promise.resolve([channel()]));
    expect(await routes()).toMatchObject({ ok: [{ resellerPubkey: RESELLER }] });
    advance(9_999);
    await routes();
    expect(list).toHaveBeenCalledTimes(1);
    advance(1);
    await routes();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("makes one call for two concurrent requests", async () => {
    const { routes, list } = setup(() => Promise.resolve([channel()]));
    const [first, second] = await Promise.all([routes(), routes()]);
    expect(first).toEqual(second);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("waits on a node error without caching it, and retries on the next call", async () => {
    const { routes, list } = setup(() => Promise.resolve([channel()]));
    list.mockRejectedValueOnce(new FiberRpcError("RPC_TIMEOUT", "node slow"));
    expect(await routes()).toEqual({ wait: "ROUTES_UNAVAILABLE" });
    expect(await routes()).toMatchObject({ ok: [{ resellerPubkey: RESELLER }] });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("applies the minimum hold balance read at refresh", async () => {
    const { routes } = setup(() =>
      Promise.resolve([
        channel({ channel_outpoint: outpoint("1"), remote_balance: 900n }),
        channel({ channel_outpoint: outpoint("2"), remote_balance: 100n }),
      ]),
    );
    expect(await routes()).toMatchObject({
      ok: [{ holdChannelOutpoint: outpoint("1"), isShared: true }],
    });
  });

  it("rethrows an error that is not a node error", async () => {
    const { routes } = setup(() => Promise.reject(new TypeError("bug")));
    await expect(routes()).rejects.toThrow(TypeError);
  });
});

describe("pinnedFinalTlcExpiryDeltaMs", () => {
  it("keeps the hold invoice's 160 minutes for a direct route", () => {
    expect(pinnedFinalTlcExpiryDeltaMs([])).toBe(IMAGE_FINAL_EXPIRY_DELTA_MS);
    expect(IMAGE_FINAL_EXPIRY_DELTA_MS).toBe(9_600_000n);
  });

  it("raises it to the largest delta of the hops in between", () => {
    expect(pinnedFinalTlcExpiryDeltaMs([14_400_000n])).toBe(14_400_000n);
    expect(pinnedFinalTlcExpiryDeltaMs([3_600_000n, 18_000_000n, 14_400_000n])).toBe(18_000_000n);
  });

  it("never goes below 160 minutes for a hop with a smaller delta", () => {
    expect(pinnedFinalTlcExpiryDeltaMs([3_600_000n])).toBe(9_600_000n);
  });

  it("uses the fallback for a hop whose delta the payer cannot read", () => {
    expect(pinnedFinalTlcExpiryDeltaMs([undefined])).toBe(DEFAULT_HOP_TLC_EXPIRY_DELTA_MS);
    expect(pinnedFinalTlcExpiryDeltaMs([undefined, 3_600_000n], 20_000_000n)).toBe(20_000_000n);
    expect(DEFAULT_HOP_TLC_EXPIRY_DELTA_MS).toBe(14_400_000n);
  });
});

import type { Channel, ChannelStateName } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  classifyChannel,
  normalizePubkey,
  summarizeChannels,
} from "#src/channels/channel-summary.ts";
import {
  createScriptedChannelClient,
  FAKE_OTHER_PEER_PUBKEY,
  RECORDED_ACCEPTOR_CHANNEL,
  RESELLER_CHANNELS,
  TWO_WAY_USER_CHANNEL,
  FAKE_SERVICE_PUBKEY,
  FAKE_USER_PUBKEYS,
  wireChannel,
  type WireChannelInput,
} from "#test/fixtures/fnn-list-channels.ts";

const CKB = 100_000_000n;

async function decode(channels: readonly Record<string, unknown>[]): Promise<readonly Channel[]> {
  return createScriptedChannelClient(() => channels).listChannels({ include_closed: true });
}

const userChannel = (overrides: Partial<WireChannelInput> = {}): Record<string, unknown> =>
  wireChannel({
    idByte: "41",
    pubkey: FAKE_USER_PUBKEYS[0],
    isAcceptor: true,
    state: "ChannelReady",
    localBalanceShannons: 5n * CKB,
    ...overrides,
  });

const serviceChannel = (overrides: Partial<WireChannelInput> = {}): Record<string, unknown> =>
  wireChannel({
    idByte: "51",
    pubkey: FAKE_SERVICE_PUBKEY,
    isAcceptor: false,
    isOneWay: false,
    state: "ChannelReady",
    localBalanceShannons: 1000n * CKB,
    ...overrides,
  });

describe("summarizeChannels over the constructed reseller node reply", () => {
  it("matches the node's list_channels: user channels, takings locked and float", async () => {
    expect(RESELLER_CHANNELS.source).toContain("not recorded");
    const summary = summarizeChannels(
      await decode(RESELLER_CHANNELS.channels),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary).toEqual({
      userChannelsOpenCount: 2,
      userChannelsPendingCount: 1,
      userChannelsClosingCount: 0,
      takingsLockedShannons: 15n * CKB,
      serviceChannelsReadyCount: 2,
      serviceChannelsNotReadyCount: 0,
      serviceInFlightCount: 0,
      floatShannons: 2200n * CKB,
      staleChannelsCount: 0,
    });
  });

  it("holds no counterparty pubkey, outpoint or payment hash of any channel", async () => {
    const summary = summarizeChannels(
      await decode(RESELLER_CHANNELS.channels),
      FAKE_SERVICE_PUBKEY,
    );
    const text = JSON.stringify(summary, (_key, value: unknown) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    for (const pubkey of [...FAKE_USER_PUBKEYS, FAKE_OTHER_PEER_PUBKEY, FAKE_SERVICE_PUBKEY]) {
      expect(text).not.toContain(pubkey);
    }
    expect(text).not.toMatch(/0x[0-9a-f]{16,}/);
  });
});

describe("summarizeChannels: user channels", () => {
  it("counts a ready one-way channel the user opened as open, its local balance as takings", async () => {
    const summary = summarizeChannels(await decode([userChannel()]), FAKE_SERVICE_PUBKEY);
    expect(summary.userChannelsOpenCount).toBe(1);
    expect(summary.takingsLockedShannons).toBe(5n * CKB);
  });

  it("counts a private two-way channel the user's node opened as a user channel too", async () => {
    const summary = summarizeChannels(
      await decode([TWO_WAY_USER_CHANNEL.channel]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.userChannelsOpenCount).toBe(1);
    expect(summary.takingsLockedShannons).toBe(102n * CKB);
  });

  it("never counts a public channel another node opened (recorded) as a user channel", async () => {
    const channels = await decode([
      RECORDED_ACCEPTOR_CHANNEL.channel,
      userChannel({ idByte: "43", isPublic: true, isOneWay: false }),
    ]);
    expect(channels.map((channel) => classifyChannel(channel, FAKE_SERVICE_PUBKEY))).toEqual([
      "other",
      "other",
    ]);
    const summary = summarizeChannels(channels, FAKE_SERVICE_PUBKEY);
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(summary.userChannelsPendingCount).toBe(0);
    expect(summary.takingsLockedShannons).toBe(0n);
  });

  it("never counts a one-way channel the kit's node opened as a user channel", async () => {
    const summary = summarizeChannels(
      await decode([userChannel({ isAcceptor: false })]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(summary.takingsLockedShannons).toBe(0n);
  });

  it.each<ChannelStateName>([
    "NegotiatingFunding",
    "CollaboratingFundingTx",
    "SigningCommitment",
    "AwaitingTxSignatures",
    "AwaitingChannelReady",
  ])("counts a user channel in %s as pending, not open and not in takings", async (state) => {
    const summary = summarizeChannels(await decode([userChannel({ state })]), FAKE_SERVICE_PUBKEY);
    expect(summary.userChannelsPendingCount).toBe(1);
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(summary.takingsLockedShannons).toBe(0n);
  });

  it("leaves a closed user channel out of open channels and takings locked", async () => {
    const summary = summarizeChannels(
      await decode([userChannel({ state: "Closed" })]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(summary.takingsLockedShannons).toBe(0n);
  });

  it("counts a user channel shutting down as closing, its balance still in takings locked", async () => {
    const summary = summarizeChannels(
      await decode([userChannel({ state: "ShuttingDown" })]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.userChannelsClosingCount).toBe(1);
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(summary.takingsLockedShannons).toBe(5n * CKB);
  });
});

describe("summarizeChannels: service channels and float", () => {
  it("sums the local balance of every ready channel to the service as float", async () => {
    const summary = summarizeChannels(
      await decode([serviceChannel(), serviceChannel({ idByte: "52", localBalanceShannons: 1n })]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.floatShannons).toBe(1000n * CKB + 1n);
    expect(summary.serviceChannelsReadyCount).toBe(2);
  });

  it.each<[ChannelStateName, number]>([
    ["AwaitingChannelReady", 1],
    ["ShuttingDown", 1],
    ["Stale", 1],
    ["Closed", 0],
  ])(
    "leaves a service channel in %s out of float; counted as not ready: %s",
    async (state, notReadyCount) => {
      const summary = summarizeChannels(
        await decode([serviceChannel({ state })]),
        FAKE_SERVICE_PUBKEY,
      );
      expect(summary.floatShannons).toBe(0n);
      expect(summary.serviceChannelsReadyCount).toBe(0);
      expect(summary.serviceChannelsNotReadyCount).toBe(notReadyCount);
    },
  );

  it("reports a stale channel as a count so the operator sees it", async () => {
    const summary = summarizeChannels(
      await decode([serviceChannel({ state: "Stale" }), userChannel({ state: "Stale" })]),
      FAKE_SERVICE_PUBKEY,
    );
    expect(summary.staleChannelsCount).toBe(2);
  });

  it("matches the configured service pubkey whatever its 0x prefix and case", async () => {
    const channels = await decode([serviceChannel()]);
    const configured = `0x${FAKE_SERVICE_PUBKEY.toUpperCase()}`;
    expect(summarizeChannels(channels, configured).floatShannons).toBe(1000n * CKB);
    expect(normalizePubkey(configured)).toBe(FAKE_SERVICE_PUBKEY);
  });

  it("leaves a UDT channel out of every CKB sum", async () => {
    const channels = await decode([
      serviceChannel({ isUdt: true }),
      userChannel({ isUdt: true, idByte: "42" }),
    ]);
    const summary = summarizeChannels(channels, FAKE_SERVICE_PUBKEY);
    expect(summary.floatShannons).toBe(0n);
    expect(summary.takingsLockedShannons).toBe(0n);
    expect(summary.userChannelsOpenCount).toBe(0);
    expect(channels.map((channel) => classifyChannel(channel, FAKE_SERVICE_PUBKEY))).toEqual([
      "other",
      "other",
    ]);
  });
});

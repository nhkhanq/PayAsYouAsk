import { createFiberClient, type Channel } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { classifyChannel } from "#src/channels/channel-summary.ts";
import {
  CONSTRUCTED_SOURCE,
  createScriptedChannelClient,
  FAKE_OTHER_PEER_PUBKEY,
  FAKE_PAYMENT_HASH,
  FAKE_SERVICE_PUBKEY,
  FAKE_USER_PUBKEYS,
  RECORDED_ACCEPTOR_CHANNEL,
  RESELLER_CHANNELS,
  TWO_WAY_USER_CHANNEL,
  FAKE_TWO_WAY_USER_PUBKEY,
} from "#test/fixtures/fnn-list-channels.ts";

const CKB = 100_000_000n;
const NODE_CHANNELS = [
  ...RESELLER_CHANNELS.channels,
  RECORDED_ACCEPTOR_CHANNEL.channel,
  TWO_WAY_USER_CHANNEL.channel,
];

// The transport is given the bare result, so the client's own list_channels reader decides.
async function parseThroughClient(
  channels: readonly Record<string, unknown>[],
): Promise<readonly Channel[]> {
  const client = createFiberClient({
    call: (call) => Promise.resolve(call.read({ channels }, `${call.method}.result`)),
  });
  return client.listChannels({ include_closed: true });
}

describe("fnn list_channels fixture", () => {
  it("is labelled constructed, and the copied channel recorded", () => {
    expect(RESELLER_CHANNELS.source).toBe(CONSTRUCTED_SOURCE);
    expect(TWO_WAY_USER_CHANNEL.source).toBe(CONSTRUCTED_SOURCE);
    expect(RECORDED_ACCEPTOR_CHANNEL.source).toMatch(/^recorded: devnet fnn 0\.10\.1/);
  });

  it("parses through the client's list_channels reader, directly and over the JSON-RPC envelope", async () => {
    const direct = await parseThroughClient(NODE_CHANNELS);
    const overHttp = await createScriptedChannelClient(() => NODE_CHANNELS).listChannels({
      include_closed: true,
    });
    expect(direct).toHaveLength(NODE_CHANNELS.length);
    expect(overHttp).toEqual(direct);
  });

  it("decodes every amount to bigint shannons, as the dashboard sums them", async () => {
    const channels = await parseThroughClient(NODE_CHANNELS);
    for (const channel of channels) {
      expect(typeof channel.local_balance).toBe("bigint");
      expect(typeof channel.remote_balance).toBe("bigint");
    }
    expect(channels.map((channel) => channel.local_balance)).toEqual([
      12n * CKB,
      3n * CKB,
      0n,
      50n * CKB,
      1500n * CKB,
      700n * CKB,
      900n * CKB,
      0x306dc4200n,
      102n * CKB,
    ]);
  });

  it("classifies the channels as the dashboard tests assume", async () => {
    const channels = await parseThroughClient(NODE_CHANNELS);
    expect(channels.map((channel) => classifyChannel(channel, FAKE_SERVICE_PUBKEY))).toEqual([
      "user",
      "user",
      "user",
      "user",
      "service",
      "service",
      "other",
      "other",
      "user",
    ]);
    expect(channels.map((channel) => [channel.is_public, channel.is_one_way])).toEqual([
      [false, true],
      [false, true],
      [false, true],
      [false, true],
      [false, false],
      [false, false],
      [false, true],
      [true, false],
      [false, false],
    ]);
    expect(channels.map((channel) => channel.state.state_name)).toEqual([
      "ChannelReady",
      "ChannelReady",
      "AwaitingChannelReady",
      "Closed",
      "ChannelReady",
      "ChannelReady",
      "ChannelReady",
      "ChannelReady",
      "ChannelReady",
    ]);
    expect(channels.map((channel) => channel.pubkey)).toEqual([
      ...FAKE_USER_PUBKEYS,
      FAKE_SERVICE_PUBKEY,
      FAKE_SERVICE_PUBKEY,
      FAKE_OTHER_PEER_PUBKEY,
      RECORDED_ACCEPTOR_CHANNEL.channel.pubkey,
      FAKE_TWO_WAY_USER_PUBKEY,
    ]);
    expect(channels[0]?.pending_tlcs[0]?.payment_hash).toBe(FAKE_PAYMENT_HASH);
  });

  it("uses fake keys of one repeated byte, distinct from each other", () => {
    const fakes = [
      FAKE_SERVICE_PUBKEY,
      ...FAKE_USER_PUBKEYS,
      FAKE_OTHER_PEER_PUBKEY,
      FAKE_TWO_WAY_USER_PUBKEY,
    ];
    expect(new Set(fakes).size).toBe(fakes.length);
    for (const pubkey of fakes) expect(pubkey).toMatch(/^0[23]([0-9a-f]{2})\1{31}$/);
  });
});

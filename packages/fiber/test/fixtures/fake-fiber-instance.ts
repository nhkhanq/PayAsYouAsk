// Assumes what fiber-js does: one store per IndexedDB prefix, kept across instances. A peer stays
// connected until stop; connect_peer by address connects the recorded channel's peer.
import type { FiberJsInstance } from "#src/in-page-node.ts";
import {
  channelJson,
  fakeNode,
  type FakeHandler,
  type FakeNode,
} from "#test/fixtures/fake-fiber-js.ts";
import { LIST_CHANNELS, NODE_INFO } from "#test/fixtures/fnn-0-10-1.ts";

const CHANNEL_PEER = LIST_CHANNELS.reply.result.channels[0]?.pubkey ?? "";
const PEER_ADDRESS = "/ip4/127.0.0.1/tcp/8228/ws";

export type FakeStores = Map<string, string[]>;
export type FakeInstance = FiberJsInstance & {
  readonly calls: FakeNode["calls"];
  readonly started: { prefix: string | undefined; keys: Uint8Array[] };
  readonly stops: { count: number };
  readonly peers: Set<string>;
};

export function fakeInstance(
  stores: FakeStores,
  options: {
    readonly hangOnStart?: boolean;
    readonly startAfterMs?: number;
    readonly extra?: Record<string, FakeHandler>;
  } = {},
): FakeInstance {
  const started: FakeInstance["started"] = { prefix: undefined, keys: [] };
  const stops = { count: 0 };
  const peers = new Set<string>();
  const store = (): string[] => {
    const prefix = started.prefix ?? "/wasm";
    const existing = stores.get(prefix) ?? [];
    stores.set(prefix, existing);
    return existing;
  };
  const node = fakeNode({
    ["list_channels"]: () => ({ channels: store().map((id) => channelJson(id, "ChannelReady")) }),
    ["node_info"]: () => NODE_INFO.reply.result,
    ["connect_peer"]: (params) => {
      peers.add(typeof params.pubkey === "string" ? params.pubkey : CHANNEL_PEER);
      return null;
    },
    ["list_peers"]: () => ({
      peers: [...peers].map((pubkey) => ({ pubkey, address: PEER_ADDRESS })),
    }),
    ["open_channel"]: () => {
      const id = `0x${(store().length + 1).toString(16).padStart(64, "0")}`;
      store().push(id);
      return { temporary_channel_id: `0x${"5a".repeat(32)}` };
    },
    ...options.extra,
  });
  return {
    calls: node.calls,
    started,
    stops,
    peers,
    invokeCommand: node.invokeCommand,
    start(_config, fiberKeyPair, ckbSecretKey, _chainSpec, _logLevel, databasePrefix) {
      started.prefix = databasePrefix;
      started.keys = [fiberKeyPair, ...(ckbSecretKey === undefined ? [] : [ckbSecretKey])];
      if (options.hangOnStart === true) return new Promise<void>(() => undefined);
      const { startAfterMs } = options;
      if (startAfterMs === undefined) return Promise.resolve();
      return new Promise<void>((resolve) => setTimeout(resolve, startAfterMs));
    },
    stop: () => {
      stops.count++;
      peers.clear();
      return Promise.resolve();
    },
  };
}

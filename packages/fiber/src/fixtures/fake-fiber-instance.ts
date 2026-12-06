// Assumes what fiber-js does: one store per IndexedDB prefix, kept across instances.
import type { FiberJsInstance } from "#src/in-page-node.ts";
import {
  channelJson,
  fakeNode,
  type FakeHandler,
  type FakeNode,
} from "#src/fixtures/fake-fiber-js.ts";

export type FakeStores = Map<string, string[]>;
export type FakeInstance = FiberJsInstance & {
  readonly calls: FakeNode["calls"];
  readonly started: { prefix: string | undefined; keys: Uint8Array[] };
  readonly stops: { count: number };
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
  const store = (): string[] => {
    const prefix = started.prefix ?? "/wasm";
    const existing = stores.get(prefix) ?? [];
    stores.set(prefix, existing);
    return existing;
  };
  const node = fakeNode({
    ["list_channels"]: () => ({ channels: store().map((id) => channelJson(id, "ChannelReady")) }),
    ["connect_peer"]: () => null,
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
      return Promise.resolve();
    },
  };
}

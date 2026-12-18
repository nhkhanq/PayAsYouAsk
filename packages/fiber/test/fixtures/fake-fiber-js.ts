// A scripted fiber-js `invokeCommand`; replies are fnn JSON shapes, assumed equal in wasm.
import type { FiberJsCommands } from "#src/fiber-js-transport.ts";
import { LIST_CHANNELS } from "#test/fixtures/fnn-0-10-1.ts";

export type FakeCall = { readonly name: string; readonly args: readonly unknown[] };
export type FakeHandler = (params: Readonly<Record<string, unknown>>) => unknown;
export type FakeNode = FiberJsCommands & { readonly calls: FakeCall[] };

export function fakeNode(handlers: Readonly<Record<string, FakeHandler>>): FakeNode {
  const calls: FakeCall[] = [];
  return {
    calls,
    invokeCommand(name, args = []) {
      calls.push({ name, args });
      const handler = handlers[name];
      if (handler === undefined) return Promise.reject(new Error(`unexpected command ${name}`));
      const [params = {}] = args as readonly Readonly<Record<string, unknown>>[];
      try {
        return Promise.resolve(handler(params));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
}

const RECORDED_CHANNEL = LIST_CHANNELS.reply.result.channels[0];

export function channelJson(
  channelId: string,
  stateName: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    ...RECORDED_CHANNEL,
    channel_id: channelId,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    pending_tlcs: [],
    state: { state_name: stateName },
    ...overrides,
  };
}

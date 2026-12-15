import type { FiberJsInstance, NodeStore, StoredNode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { BrowserEnv } from "#src/shared/node/browser-support.ts";
import {
  createNodeRuntime,
  type LoadedFiber,
  type NodeRuntimeOptions,
} from "#src/shared/node/node-runtime.ts";

const SUPPORTED: BrowserEnv = {
  isCrossOriginIsolated: true,
  hasSharedArrayBuffer: true,
  hasWebAssembly: true,
  hasWorker: true,
  hasIndexedDb: true,
  hasWebLocks: true,
};

// Assumes fiber-js answers these commands with fnn's JSON shapes, as the fiber package's fakes do.
function fakeFiber(): FiberJsInstance & { starts: number } {
  const replies: Readonly<Record<string, unknown>> = {
    ["list_channels"]: { channels: [] },
    ["list_peers"]: { peers: [] },
  };
  const fiber = {
    starts: 0,
    invokeCommand: (name: string) =>
      name in replies ? Promise.resolve(replies[name]) : Promise.reject(new Error(name)),
    start: () => {
      fiber.starts += 1;
      return Promise.resolve();
    },
    stop: () => Promise.resolve(),
  };
  return fiber;
}

function memoryStore(): NodeStore {
  let current: StoredNode | undefined;
  return {
    load: () => Promise.resolve(current),
    save: (node) => {
      current = node;
      return Promise.resolve();
    },
  };
}

function options(overrides: Partial<NodeRuntimeOptions> & { loads?: { count: number } }) {
  const loads = overrides.loads ?? { count: 0 };
  const fiber = fakeFiber();
  const runtimeOptions: NodeRuntimeOptions = {
    env: SUPPORTED,
    loadFiber: (): Promise<LoadedFiber> => {
      loads.count += 1;
      return Promise.resolve({ fiber, config: "fiber: {}" });
    },
    store: memoryStore(),
    visibility: { isHidden: () => false, subscribe: () => () => undefined },
    lockStore: () => Promise.resolve({ ok: { release: () => undefined } }),
    newDatabasePrefix: () => "payasyouask:testnet:test",
    ...overrides,
  };
  return { runtimeOptions, loads, fiber };
}

describe("node runtime", () => {
  it("reports credit mode for an unsupported browser and never loads fiber-js", async () => {
    const { runtimeOptions, loads } = options({
      env: { ...SUPPORTED, isCrossOriginIsolated: false },
    });
    const runtime = createNodeRuntime(runtimeOptions);
    expect(runtime.getStatus()).toEqual({ unsupported: "PAGE_NOT_ISOLATED" });
    await runtime.start();
    expect(runtime.getStatus()).toEqual({ unsupported: "PAGE_NOT_ISOLATED" });
    expect(loads.count).toBe(0);
  });

  it("loads fiber-js once and starts one node when start is called twice", async () => {
    const { runtimeOptions, loads, fiber } = options({});
    const runtime = createNodeRuntime(runtimeOptions);
    await Promise.all([runtime.start(), runtime.start()]);
    expect(loads.count).toBe(1);
    expect(fiber.starts).toBe(1);
    expect(runtime.getStatus()).toMatchObject({ phase: "ready" });
  });

  it("reports NODE_START_FAILED when fiber-js cannot load", async () => {
    const { runtimeOptions } = options({ loadFiber: () => Promise.reject(new Error("chunk")) });
    const runtime = createNodeRuntime(runtimeOptions);
    await runtime.start();
    expect(runtime.getStatus()).toEqual({ stopped: "NODE_START_FAILED" });
  });

  it("reports NODE_IN_OTHER_TAB when another tab holds the prefix", async () => {
    const { runtimeOptions, fiber } = options({
      lockStore: () => Promise.resolve({ refuse: "NODE_IN_OTHER_TAB" }),
    });
    const runtime = createNodeRuntime(runtimeOptions);
    await runtime.start();
    expect(runtime.getStatus()).toEqual({ stopped: "NODE_IN_OTHER_TAB" });
    expect(fiber.starts).toBe(0);
  });

  it("notifies subscribers as the status changes", async () => {
    const { runtimeOptions } = options({});
    const runtime = createNodeRuntime(runtimeOptions);
    let changes = 0;
    runtime.subscribe(() => (changes += 1));
    await runtime.start();
    expect(changes).toBeGreaterThan(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import { whenNodeReady } from "#src/shared/node/when-ready.ts";

const READY = { phase: "ready", channels: [] } as unknown as NodeStatus;
const PAUSED = { phase: "paused", channels: [] } as unknown as NodeStatus;

function fakeRuntime(initial: NodeStatus) {
  let status = initial;
  const listeners = new Set<() => void>();
  return {
    runtime: {
      getStatus: () => status,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    set(next: NodeStatus) {
      status = next;
      for (const listener of listeners) listener();
    },
    listenerCount: () => listeners.size,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("whenNodeReady", () => {
  it("answers yes after a short settle when the node is already ready", async () => {
    const { runtime } = fakeRuntime(READY);
    let isReady: boolean | undefined;
    void whenNodeReady(runtime, { timeoutMs: 10_000, settleMs: 2000 }).then((isNowReady) => {
      isReady = isNowReady;
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(isReady).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(isReady).toBe(true);
  });

  it("waits for a paused node to come back, then stops listening", async () => {
    const node = fakeRuntime(PAUSED);
    let isReady: boolean | undefined;
    void whenNodeReady(node.runtime, { timeoutMs: 60_000, settleMs: 1000 }).then((isNowReady) => {
      isReady = isNowReady;
    });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(isReady).toBeUndefined();
    node.set(READY);
    await vi.advanceTimersByTimeAsync(1000);
    expect(isReady).toBe(true);
    expect(node.listenerCount()).toBe(0);
  });

  it("answers no when the node does not come back in time", async () => {
    const node = fakeRuntime(PAUSED);
    let isReady: boolean | undefined;
    void whenNodeReady(node.runtime, { timeoutMs: 5000, settleMs: 1000 }).then((isNowReady) => {
      isReady = isNowReady;
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(isReady).toBe(false);
    expect(node.listenerCount()).toBe(0);
  });

  it("does not count a node that pauses again during the settle", async () => {
    const node = fakeRuntime(READY);
    let isReady: boolean | undefined;
    void whenNodeReady(node.runtime, { timeoutMs: 5000, settleMs: 1000 }).then((isNowReady) => {
      isReady = isNowReady;
    });
    await vi.advanceTimersByTimeAsync(500);
    node.set(PAUSED);
    await vi.advanceTimersByTimeAsync(4500);
    expect(isReady).toBe(false);
  });
});

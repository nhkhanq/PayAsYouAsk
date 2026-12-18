import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUsageWriter } from "#src/usage/usage-writer.ts";

const DELAY_MS = 1000;

// The fake disk: each write is recorded, and can be held open or made to fail.
function setup() {
  const state = { value: 0 };
  const writes: number[] = [];
  const errors: unknown[] = [];
  const recoveries: number[] = [];
  const disk = { failures: 0, hold: undefined as Promise<void> | undefined };
  const writer = createUsageWriter({
    read: () => state.value,
    write: async (value) => {
      writes.push(value);
      if (disk.hold !== undefined) await disk.hold;
      if (disk.failures > 0) {
        disk.failures -= 1;
        throw new Error("disk full");
      }
    },
    delayMs: DELAY_MS,
    onError: (error) => errors.push(error),
    onRecover: () => recoveries.push(writes.length),
  });
  const change = (value: number): void => {
    state.value = value;
    writer.request();
  };
  return { writer, writes, errors, recoveries, disk, change };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createUsageWriter", () => {
  it("writes nothing at once, then one write carrying every change of the delay", async () => {
    const { writes, change } = setup();
    change(1);
    change(2);
    change(3);
    expect(writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    expect(writes).toEqual([3]);
    await vi.advanceTimersByTimeAsync(DELAY_MS * 5);
    expect(writes).toEqual([3]);
  });

  it("runs one write at a time and writes again after it for changes made meanwhile", async () => {
    const { writes, disk, change } = setup();
    let release = (): void => undefined;
    disk.hold = new Promise((resolve) => {
      release = resolve;
    });
    change(1);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    change(2);
    await vi.advanceTimersByTimeAsync(DELAY_MS * 3);
    expect(writes).toEqual([1]);
    disk.hold = undefined;
    release();
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    expect(writes).toEqual([1, 2]);
  });

  it("reports a failed write once, retries until one works, then reports recovery", async () => {
    const { writer, writes, errors, recoveries, disk, change } = setup();
    disk.failures = 2;
    change(1);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    expect(errors).toHaveLength(1);
    expect(writer.isFailing()).toBe(true);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    expect(writer.isFailing()).toBe(true);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    expect(writer.isFailing()).toBe(false);
    expect(writes).toEqual([1, 1, 1]);
    expect(errors).toHaveLength(1);
    expect(recoveries).toEqual([3]);
  });

  it("flushes a pending change at once, and does nothing when everything is saved", async () => {
    const { writer, writes, change } = setup();
    change(7);
    expect(await writer.flush()).toBe(true);
    expect(writes).toEqual([7]);
    expect(await writer.flush()).toBe(true);
    expect(writes).toEqual([7]);
    await vi.advanceTimersByTimeAsync(DELAY_MS * 2);
    expect(writes).toEqual([7]);
  });

  it("says a flush did not save everything when its write fails", async () => {
    const { writer, disk, change } = setup();
    disk.failures = 1;
    change(1);
    expect(await writer.flush()).toBe(false);
    expect(await writer.flush()).toBe(true);
  });

  it("never answers saved for two overlapping flushes whose writes fail", async () => {
    const { writer, writes, disk, change } = setup();
    let release = (): void => undefined;
    disk.hold = new Promise((resolve) => {
      release = resolve;
    });
    change(1);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    change(2);
    const first = writer.flush();
    const second = writer.flush();
    disk.hold = undefined;
    // The running write and both flushes' writes fail.
    disk.failures = 3;
    release();
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(writes).toEqual([1, 2, 2]);
    expect(await writer.flush()).toBe(true);
  });

  it("waits for a running write before flushing the change made during it", async () => {
    const { writer, writes, disk, change } = setup();
    let release = (): void => undefined;
    disk.hold = new Promise((resolve) => {
      release = resolve;
    });
    change(1);
    await vi.advanceTimersByTimeAsync(DELAY_MS);
    change(2);
    const flushed = writer.flush();
    disk.hold = undefined;
    release();
    await flushed;
    expect(writes).toEqual([1, 2]);
  });
});

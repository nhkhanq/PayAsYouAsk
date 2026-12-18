import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoicePaidState } from "#src/poll-states.ts";
import { pollUntil } from "#src/poll-until.ts";
import { FiberRpcError, type FiberRpcErrorCode } from "#src/rpc-error.ts";
import type { CkbInvoiceStatus } from "#src/rpc-types.ts";

// Assumes the RPC client reports a failed call as a FiberRpcError with a code from rpc-error.ts.
const rpcError = (code: FiberRpcErrorCode): FiberRpcError => new FiberRpcError(code, code);

type Step = CkbInvoiceStatus | Error;

function scriptedRead(steps: readonly Step[]) {
  let index = 0;
  return vi.fn((): Promise<CkbInvoiceStatus> => {
    const step = steps[Math.min(index, steps.length - 1)];
    index += 1;
    if (step === undefined) return Promise.reject(new Error("empty script"));
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
  });
}

type Settlement =
  | { readonly status: "pending" }
  | { readonly status: "fulfilled" }
  | { readonly status: "rejected"; readonly reason: unknown };

function trackSettlement(promise: Promise<unknown>): () => Settlement {
  let settlement: Settlement = { status: "pending" };
  promise.then(
    () => {
      settlement = { status: "fulfilled" };
    },
    (reason: unknown) => {
      settlement = { status: "rejected", reason };
    },
  );
  return () => settlement;
}

describe("pollUntil", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns reached with the value once the predicate holds", async () => {
    const read = scriptedRead(["Open", "Open", "Paid"]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 10_000,
    });
    await vi.advanceTimersByTimeAsync(5000);

    await expect(poll).resolves.toEqual({ outcome: "reached", lastObserved: "Paid" });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("returns failed with the value and reads no more", async () => {
    const read = scriptedRead(["Open", "Cancelled"]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 10_000,
    });
    await vi.advanceTimersByTimeAsync(20_000);

    await expect(poll).resolves.toEqual({ outcome: "failed", lastObserved: "Cancelled" });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("returns timeout, neither reached nor failed, after a last read at the deadline", async () => {
    const read = scriptedRead(["Open"]);
    const poll = pollUntil({ read, observe: invoicePaidState, intervalMs: 1000, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(20_000);

    const result = await poll;
    expect(result).toEqual({ outcome: "timeout", lastObserved: "Open" });
    expect(result.outcome).not.toBe("reached");
    expect(result.outcome).not.toBe("failed");
    expect(read).toHaveBeenCalledTimes(6);
  });

  it("returns timeout with no value when every read fails transiently", async () => {
    const read = scriptedRead([rpcError("RPC_NETWORK")]);
    const poll = pollUntil({ read, observe: invoicePaidState, intervalMs: 1000, timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(poll).resolves.toEqual({ outcome: "timeout", lastObserved: undefined });
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("retries transient errors within the timeout instead of ending the poll", async () => {
    const read = scriptedRead([rpcError("RPC_TIMEOUT"), rpcError("RPC_HTTP_STATUS"), "Paid"]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 10_000,
    });
    await vi.advanceTimersByTimeAsync(5000);

    await expect(poll).resolves.toEqual({ outcome: "reached", lastObserved: "Paid" });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("keeps the last value read when transient errors run to the deadline", async () => {
    const read = scriptedRead(["Open", rpcError("RPC_NETWORK")]);
    const poll = pollUntil({ read, observe: invoicePaidState, intervalMs: 1000, timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(poll).resolves.toEqual({ outcome: "timeout", lastObserved: "Open" });
  });

  it.each(["RPC_UNAUTHORIZED", "RPC_ERROR"] as const)(
    "rethrows a definite refusal %s without reading again",
    async (code) => {
      const read = scriptedRead([rpcError(code)]);
      const poll = pollUntil({
        read,
        observe: invoicePaidState,
        intervalMs: 1000,
        timeoutMs: 10_000,
      });
      const settled = expect(poll).rejects.toMatchObject({ name: "FiberRpcError", code });
      await vi.advanceTimersByTimeAsync(20_000);

      await settled;
      expect(read).toHaveBeenCalledTimes(1);
    },
  );

  it("rethrows an error that is not a FiberRpcError", async () => {
    const error = new TypeError("broken reader");
    const read = scriptedRead([error]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 10_000,
    });
    const settled = expect(poll).rejects.toBe(error);
    await vi.advanceTimersByTimeAsync(20_000);

    await settled;
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("retries the errors a custom isTransientError accepts", async () => {
    const read = scriptedRead([new Error("node starting"), "Paid"]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 10_000,
      isTransientError: (error) => error instanceof Error && error.message === "node starting",
    });
    await vi.advanceTimersByTimeAsync(5000);

    await expect(poll).resolves.toEqual({ outcome: "reached", lastObserved: "Paid" });
  });

  it("stops reading when cancelled during the wait between reads", async () => {
    const controller = new AbortController();
    const reason = new Error("left the page");
    const read = scriptedRead(["Open"]);
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    const settled = trackSettlement(poll);
    await vi.advanceTimersByTimeAsync(500);
    controller.abort(reason);
    await vi.advanceTimersByTimeAsync(1);

    expect(settled()).toEqual({ status: "rejected", reason });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stops reading when cancelled while a read is in flight", async () => {
    const controller = new AbortController();
    const reason = new Error("left the page");
    const read = vi.fn(
      (signal: AbortSignal | undefined): Promise<CkbInvoiceStatus> =>
        new Promise((resolve) => {
          expect(signal).toBe(controller.signal);
          setTimeout(() => {
            resolve("Open");
          }, 2000);
        }),
    );
    const poll = pollUntil({
      read,
      observe: invoicePaidState,
      intervalMs: 1000,
      timeoutMs: 60_000,
      signal: controller.signal,
    });
    const settled = trackSettlement(poll);
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort(reason);
    await vi.advanceTimersByTimeAsync(1);

    expect(settled()).toEqual({ status: "rejected", reason });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("never reads when the signal is already aborted", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    controller.abort(reason);
    const read = scriptedRead(["Paid"]);

    await expect(
      pollUntil({
        read,
        observe: invoicePaidState,
        intervalMs: 1000,
        timeoutMs: 5000,
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { intervalMs: 0, timeoutMs: 5000 },
    { intervalMs: -1, timeoutMs: 5000 },
    { intervalMs: Number.NaN, timeoutMs: 5000 },
    { intervalMs: Number.POSITIVE_INFINITY, timeoutMs: 5000 },
    { intervalMs: 1000, timeoutMs: -1 },
    { intervalMs: 1000, timeoutMs: Number.NaN },
    { intervalMs: 1000, timeoutMs: Number.POSITIVE_INFINITY },
  ])("refuses intervalMs $intervalMs with timeoutMs $timeoutMs before any read", async (times) => {
    const read = scriptedRead(["Paid"]);

    await expect(pollUntil({ read, observe: invoicePaidState, ...times })).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    { status: "Open", outcome: "timeout" },
    { status: "Paid", outcome: "reached" },
  ] as const)("reads exactly once with timeoutMs 0 ($status)", async ({ status, outcome }) => {
    const read = scriptedRead([status]);
    const poll = pollUntil({ read, observe: invoicePaidState, intervalMs: 1000, timeoutMs: 0 });
    await vi.advanceTimersByTimeAsync(10_000);

    await expect(poll).resolves.toEqual({ outcome, lastObserved: status });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("shortens the last wait so the final read lands on the deadline", async () => {
    const readAtMs: number[] = [];
    const startMs = Date.now();
    const read = vi.fn((): Promise<CkbInvoiceStatus> => {
      readAtMs.push(Date.now() - startMs);
      return Promise.resolve("Open");
    });
    const poll = pollUntil({ read, observe: invoicePaidState, intervalMs: 3000, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(20_000);

    await expect(poll).resolves.toMatchObject({ outcome: "timeout" });
    expect(readAtMs).toEqual([0, 3000, 5000]);
  });
});

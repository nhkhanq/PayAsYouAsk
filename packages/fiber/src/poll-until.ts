import { decidePollOutcome, type PollObservation, type PollOutcome } from "@payasyouask/core";
import { isOutcomeUnknown } from "#src/rpc-error.ts";

export type PollState = PollObservation<unknown>["state"];

export type PollUntilOptions<T> = {
  readonly read: (signal: AbortSignal | undefined) => Promise<T>;
  readonly observe: (value: T) => PollState;
  readonly intervalMs: number;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly isTransientError?: (error: unknown) => boolean;
};

export async function pollUntil<T>(options: PollUntilOptions<T>): Promise<PollOutcome<T>> {
  const { read, observe, intervalMs, timeoutMs, signal } = options;
  const isTransientError = options.isTransientError ?? isOutcomeUnknown;
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) {
    throw new RangeError(`intervalMs must be a finite number above 0, got ${String(intervalMs)}`);
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new RangeError(
      `timeoutMs must be a finite number of 0 or more, got ${String(timeoutMs)}`,
    );
  }
  const deadlineMs = Date.now() + timeoutMs;
  let lastValue: T | undefined;
  for (;;) {
    signal?.throwIfAborted();
    let observation: PollObservation<T>;
    try {
      const value = await untilAborted(read(signal), signal);
      lastValue = value;
      observation = { state: observe(value), value };
    } catch (error) {
      // Converted to an outcome: a transient error is "can't confirm yet", so the poll goes on.
      signal?.throwIfAborted();
      if (!isTransientError(error)) throw error;
      observation = { state: "pending", value: lastValue };
    }

    const outcome = decidePollOutcome({ observation, nowMs: Date.now(), deadlineMs });
    if (outcome !== undefined) return outcome;
    await sleep(Math.min(intervalMs, Math.max(0, deadlineMs - Date.now())), signal);
  }
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      resolve(rejectedWithReason(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted === true) {
      resolve(rejectedWithReason(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      if (signal !== undefined) resolve(rejectedWithReason(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// The executor's throw rejects with signal.reason unchanged, whatever its type.
function rejectedWithReason(signal: AbortSignal): Promise<never> {
  return new Promise<never>(() => {
    signal.throwIfAborted();
  });
}

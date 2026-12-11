/**
 * Saves the usage counts in the background. Changes made close together are written once, at most
 * one write runs at a time, and the request path never waits for the disk.
 */
export type UsageWriter = {
  /** Something changed: a write follows within `delayMs`, with any other change by then. */
  readonly request: () => void;
  /** True after a write failed, until a later write succeeds. */
  readonly isFailing: () => boolean;
  /** Writes any unsaved change and waits for it. True when everything is saved. */
  readonly flush: () => Promise<boolean>;
};

export function createUsageWriter<T>(options: {
  /** Reads the newest state at write time, so one write carries every change before it. */
  readonly read: () => T;
  readonly write: (state: T) => Promise<void>;
  readonly delayMs: number;
  /** Called when writes start failing, not on every retry, so a lasting fault logs once. */
  readonly onError: (error: unknown) => void;
  /** Called when a write succeeds again after failing. */
  readonly onRecover?: () => void;
}): UsageWriter {
  const { read, write, delayMs, onError, onRecover } = options;
  let isDirty = false;
  let isFailing = false;
  let timer: NodeJS.Timeout | undefined;
  let inFlight: Promise<void> | undefined;

  function cancelTimer(): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule(): void {
    if (timer !== undefined || inFlight !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      void start();
    }, delayMs);
    // A pending write never keeps the process alive on its own; shutdown calls flush.
    timer.unref();
  }

  // Never rejects: a failure is reported once and retried until a write succeeds.
  async function writeNow(): Promise<void> {
    isDirty = false;
    try {
      await write(read());
      if (isFailing) onRecover?.();
      isFailing = false;
    } catch (error) {
      if (!isFailing) onError(error);
      isFailing = true;
      // Still not saved: try again after the next delay, even if nothing else changes.
      isDirty = true;
    }
  }

  function start(): Promise<void> {
    const running = writeNow().finally(() => {
      inFlight = undefined;
      if (isDirty) schedule();
    });
    inFlight = running;
    return running;
  }

  return {
    request() {
      isDirty = true;
      schedule();
    },
    isFailing: () => isFailing,
    // Waits out every write in flight, so a write another flush started is never taken as saved.
    async flush() {
      let hasWritten = false;
      for (;;) {
        // A running write may have scheduled a follow-up; this flush replaces it.
        cancelTimer();
        if (inFlight !== undefined) {
          await inFlight;
          continue;
        }
        if (!isDirty) return true;
        if (hasWritten) return false;
        hasWritten = true;
        await start();
      }
    },
  };
}

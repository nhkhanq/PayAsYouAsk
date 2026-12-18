/** Changes made close together are written once; requests never wait for the disk. */
export type UsageWriter = {
  /** A write follows within `delayMs`. */
  readonly request: () => void;
  /** True after a write failed, until a later write succeeds. */
  readonly isFailing: () => boolean;
  /** True when everything is saved. */
  readonly flush: () => Promise<boolean>;
};

export function createUsageWriter<T>(options: {
  /** Called at write time, so one write carries every change before it. */
  readonly read: () => T;
  readonly write: (state: T) => Promise<void>;
  readonly delayMs: number;
  /** Called when writes start failing, not on every retry. */
  readonly onError: (error: unknown) => void;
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

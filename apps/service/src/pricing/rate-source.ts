import type { RateReading } from "@payasyouask/core";

export type RateSource = {
  readonly name: string;
  /** Never throws: `undefined` on any failure, so a bad source falls through to the next. */
  readonly read: () => Promise<RateReading | undefined>;
};

export type RateProvider = {
  /** Asks the sources in order; the first usable reading replaces the cached one. */
  readonly refresh: () => Promise<void>;
  /** The last good reading. Its age is judged when a quote is built, not here. */
  readonly current: () => RateReading | undefined;
};

export function createRateProvider(options: {
  readonly sources: readonly RateSource[];
  readonly now: () => number;
  readonly maxAgeMs: number;
  /** Receives the source name and a code, never a response body or a URL. */
  readonly onError: (sourceName: string, code: "SOURCE_THREW" | "READING_UNUSABLE") => void;
}): RateProvider {
  const { sources, now, maxAgeMs, onError } = options;
  let cached: RateReading | undefined;

  function isUsable(reading: RateReading, nowMs: number): boolean {
    const ageMs = nowMs - reading.observedAtMs;
    return (
      typeof reading.ckbRateMicroUsdCentsPerCkb === "bigint" &&
      reading.ckbRateMicroUsdCentsPerCkb > 0n &&
      Number.isSafeInteger(reading.observedAtMs) &&
      ageMs >= 0 &&
      ageMs < maxAgeMs
    );
  }

  return {
    async refresh() {
      for (const source of sources) {
        let reading: RateReading | undefined;
        try {
          reading = await source.read();
        } catch {
          // A source that breaks its contract is skipped like one that failed; the caller hears of it.
          onError(source.name, "SOURCE_THREW");
          continue;
        }
        if (reading === undefined) continue;
        if (!isUsable(reading, now())) {
          onError(source.name, "READING_UNUSABLE");
          continue;
        }
        cached = reading;
        return;
      }
    },
    current: () => cached,
  };
}

/** Runs `refresh` unless the previous run has not finished, so fetches never overlap. */
export function createSingleFlight(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    if (running !== undefined) return running;
    running = run().finally(() => {
      running = undefined;
    });
    return running;
  };
}

/** Test helper: a source that returns what it is set to, with no network. */
export function createFakeRateSource(
  name: string,
  initial: RateReading | undefined,
): RateSource & { set: (reading: RateReading | undefined) => void } {
  let reading = initial;
  return {
    name,
    read: () => Promise.resolve(reading),
    set(next) {
      reading = next;
    },
  };
}

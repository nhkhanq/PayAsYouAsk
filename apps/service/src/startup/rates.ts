import type { ServiceConfig } from "#src/config.ts";
import type { Logger } from "#src/logging/logger.ts";
import { createHttpRateSource, createUsdPerCkbParser } from "#src/pricing/http-rate-source.ts";
import {
  createRateProvider,
  createSingleFlight,
  type RateSource,
} from "#src/pricing/rate-source.ts";

const RATE_FETCH_TIMEOUT_MS = 5000;
// Simulated: 0.1 US cent per CKB, used only when no rate source is configured.
const SIMULATED_RATE_MICRO_USD_CENTS_PER_CKB = 100_000n;

export type Rates = {
  readonly rates: ReturnType<typeof createRateProvider>;
  readonly isRateSimulated: boolean;
};

/** The CKB rate, read now and then on an interval from the configured sources. */
export function createRates(config: ServiceConfig, logger: Logger, nowMs: () => number): Rates {
  const configuredSources: RateSource[] = config.rateSources.map((source, index) =>
    createHttpRateSource({
      name: index === 0 ? "primary" : "fallback",
      url: source.url,
      fetch,
      timeoutMs: RATE_FETCH_TIMEOUT_MS,
      parse: createUsdPerCkbParser(source.fieldPath),
      now: nowMs,
      onError: (code) => {
        logger.warn("rate source error", { source: index === 0 ? "primary" : "fallback", code });
      },
    }),
  );
  const isRateSimulated = configuredSources.length === 0;
  const sources: RateSource[] = isRateSimulated
    ? [
        {
          name: "simulated",
          read: () =>
            Promise.resolve({
              ckbRateMicroUsdCentsPerCkb: SIMULATED_RATE_MICRO_USD_CENTS_PER_CKB,
              observedAtMs: nowMs(),
            }),
        },
      ]
    : configuredSources;
  const rates = createRateProvider({
    sources,
    now: nowMs,
    maxAgeMs: config.rateStaleAfterMs,
    onError: (source, code) => {
      logger.warn("rate source unusable", { source, code });
    },
  });
  const refreshOnce = createSingleFlight(() => rates.refresh());
  const refreshRate = (): void => {
    refreshOnce().catch((error: unknown) => {
      logger.error("rate refresh failed", { error });
    });
  };
  refreshRate();
  setInterval(refreshRate, config.rateRefreshMs).unref();
  return { rates, isRateSimulated };
}

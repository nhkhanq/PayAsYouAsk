// Reads how much the AI provider account can still spend, and pauses new uses below a floor, so
// no one pays for a use the provider would refuse. Uses already paid are never stopped.

export type ProviderCreditState = {
  /** The last read, less the costs recorded since; undefined before the first good read. */
  readonly remainingUsdMicros: bigint | undefined;
  readonly readAtMs: number | undefined;
  readonly isLow: boolean;
};

export type ProviderCreditGuard = {
  readonly refresh: () => Promise<void>;
  readonly recordSpend: (costUsd: number) => void;
  /** When new uses may be tried again, or undefined while credit is above the floor. */
  readonly pausedUntil: (nowMs: number) => number | undefined;
  readonly state: () => ProviderCreditState;
};

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

const MIN_PAUSE_MS = 1000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const toMicros = (usd: number): bigint => BigInt(Math.floor(usd * 1e6));

export function createProviderCreditGuard(options: {
  readonly baseUrl: string;
  readonly providerApiKey: string;
  readonly fetch: FetchLike;
  readonly now: () => number;
  readonly timeoutMs: number;
  readonly floorUsdMicros: bigint;
  readonly checkEveryMs: number;
  readonly onChange?: (state: ProviderCreditState) => void;
  readonly onError?: (message: string, error?: unknown) => void;
}): ProviderCreditGuard {
  let readUsdMicros: bigint | undefined;
  let spentUsdMicros = 0n;
  let readAtMs: number | undefined;
  let checkedAtMs = options.now();
  let isLow = false;

  const remaining = (): bigint | undefined =>
    readUsdMicros === undefined ? undefined : readUsdMicros - spentUsdMicros;

  const state = (): ProviderCreditState => ({
    remainingUsdMicros: remaining(),
    readAtMs,
    isLow,
  });

  const update = (): void => {
    const left = remaining();
    const isNowLow = left !== undefined && left < options.floorUsdMicros;
    if (isNowLow === isLow) return;
    isLow = isNowLow;
    options.onChange?.(state());
  };

  const readData = async (path: string): Promise<Record<string, unknown> | undefined> => {
    const response = await options.fetch(`${options.baseUrl}${path}`, {
      headers: { authorization: `Bearer ${options.providerApiKey}` },
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    return isRecord(body) && isRecord(body.data) ? body.data : undefined;
  };

  return {
    async refresh() {
      checkedAtMs = options.now();
      let key: Record<string, unknown> | undefined;
      let credits: Record<string, unknown> | undefined;
      try {
        [key, credits] = await Promise.all([readData("/key"), readData("/credits")]);
      } catch (error) {
        // Converted to an outcome: the last good reading stands until the next check.
        options.onError?.("provider credit not read", error);
        return;
      }
      const candidates: bigint[] = [];
      if (isAmount(key?.limit_remaining)) candidates.push(toMicros(key.limit_remaining));
      if (isAmount(credits?.total_credits) && isAmount(credits.total_usage)) {
        candidates.push(toMicros(credits.total_credits - credits.total_usage));
      }
      const [first, ...rest] = candidates;
      if (first === undefined) {
        options.onError?.("provider credit not read: no amount in the answer");
        return;
      }
      readUsdMicros = rest.reduce((low, next) => (next < low ? next : low), first);
      spentUsdMicros = 0n;
      readAtMs = checkedAtMs;
      update();
    },

    recordSpend(costUsd) {
      if (!isAmount(costUsd) || costUsd <= 0) return;
      spentUsdMicros += BigInt(Math.ceil(costUsd * 1e6 - 1e-9));
      update();
    },

    pausedUntil(nowMs) {
      if (!isLow) return undefined;
      return Math.max(nowMs + MIN_PAUSE_MS, checkedAtMs + options.checkEveryMs);
    },

    state,
  };
}

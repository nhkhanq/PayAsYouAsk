// The user's spending limits and recent spends on this device, validated on read.
import { NO_SPENDING_LIMITS, type Spend, type SpendingLimits } from "@payasyouask/core";

export const SPENDING_STORAGE_NAME = "payasyouask-spending";
export const SPENDING_VERSION = 1;
// Two days always cover the local day so far; older spends no longer count.
const KEEP_SPENDS_MS = 2 * 24 * 60 * 60 * 1000;

/** A spend, and the workspace it was made in; absent in Personal. */
export type TaggedSpend = Spend & { readonly workspaceId?: string };

export type Spending = {
  readonly limits: SpendingLimits;
  readonly spends: readonly TaggedSpend[];
};

export type SpendingStore = {
  /** Undefined when the saved value is corrupted: the app then pays nothing until limits are
   * saved again. */
  readonly load: () => Spending | undefined;
  readonly saveLimits: (limits: SpendingLimits) => boolean;
  /** Adds a spend, or replaces the one with the same id. */
  readonly recordSpend: (spend: TaggedSpend) => boolean;
  readonly forgetSpend: (id: string) => boolean;
};

type StoredSpend = {
  readonly id: string;
  readonly model: string;
  readonly totalShannons: string;
  readonly atMs: number;
  readonly isConfirmed: boolean;
  readonly workspaceId?: string;
};

type StoredSpending = {
  readonly version: typeof SPENDING_VERSION;
  readonly dailyShannons?: string;
  readonly perModelShannons: readonly (readonly [string, string])[];
  readonly spends: readonly StoredSpend[];
};

const AMOUNT_PATTERN = /^\d{1,30}$/;
const EMPTY: Spending = { limits: NO_SPENDING_LIMITS, spends: [] };

const isAmount = (value: unknown): value is string =>
  typeof value === "string" && AMOUNT_PATTERN.test(value);

function readSpend(value: unknown): TaggedSpend | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { id, model, totalShannons, atMs, isConfirmed, workspaceId } = value as Record<
    string,
    unknown
  >;
  if (typeof id !== "string" || typeof model !== "string" || !isAmount(totalShannons)) {
    return undefined;
  }
  if (typeof atMs !== "number" || !Number.isFinite(atMs) || typeof isConfirmed !== "boolean") {
    return undefined;
  }
  if (workspaceId !== undefined && typeof workspaceId !== "string") return undefined;
  return {
    id,
    model,
    totalShannons: BigInt(totalShannons),
    atMs,
    isConfirmed,
    ...(workspaceId === undefined ? {} : { workspaceId }),
  };
}

function readPair(value: unknown): readonly [string, bigint] | undefined {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const [model, amount] = value as readonly unknown[];
  return typeof model === "string" && isAmount(amount) ? [model, BigInt(amount)] : undefined;
}

export function readSpending(value: unknown): Spending | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { version, dailyShannons, perModelShannons, spends } = value as Record<string, unknown>;
  if (version !== SPENDING_VERSION || !Array.isArray(perModelShannons) || !Array.isArray(spends)) {
    return undefined;
  }
  if (dailyShannons !== undefined && !isAmount(dailyShannons)) return undefined;
  const pairs = perModelShannons.map(readPair);
  const read = spends.map(readSpend);
  if (pairs.some((pair) => pair === undefined) || read.some((s) => s === undefined)) {
    return undefined;
  }
  return {
    limits: {
      ...(dailyShannons === undefined ? {} : { dailyShannons: BigInt(dailyShannons) }),
      perModelShannons: new Map(pairs.filter((pair) => pair !== undefined)),
    },
    spends: read.filter((spend) => spend !== undefined),
  };
}

function toStored({ limits, spends }: Spending): StoredSpending {
  const { dailyShannons } = limits;
  return {
    version: SPENDING_VERSION,
    ...(dailyShannons === undefined ? {} : { dailyShannons: dailyShannons.toString() }),
    perModelShannons: [...limits.perModelShannons].map(([model, amount]) => [
      model,
      amount.toString(),
    ]),
    spends: spends.map((spend) => ({ ...spend, totalShannons: spend.totalShannons.toString() })),
  };
}

export function createSpendingStore(storage: () => Storage, nowMs: () => number): SpendingStore {
  function load(): Spending | undefined {
    let text: string | null;
    try {
      text = storage().getItem(SPENDING_STORAGE_NAME);
    } catch {
      // Storage that cannot be used holds no limits; saving one there fails, and says so.
      return EMPTY;
    }
    if (text === null) return EMPTY;
    try {
      return readSpending(JSON.parse(text));
    } catch {
      return undefined;
    }
  }

  // Only saving limits replaces an unreadable value; a spend never does, so none is lost unseen.
  function update(change: (current: Spending) => Spending, unreadable?: Spending): boolean {
    const current = load() ?? unreadable;
    if (current === undefined) return false;
    const next = change(current);
    const keptAfterMs = nowMs() - KEEP_SPENDS_MS;
    const spends = next.spends.filter((spend) => spend.atMs >= keptAfterMs);
    try {
      storage().setItem(SPENDING_STORAGE_NAME, JSON.stringify(toStored({ ...next, spends })));
    } catch {
      return false;
    }
    return true;
  }

  const without = (spends: readonly TaggedSpend[], id: string): readonly TaggedSpend[] =>
    spends.filter((spend) => spend.id !== id);

  return {
    load,
    saveLimits: (limits) => update((current) => ({ ...current, limits }), EMPTY),
    recordSpend: (spend) =>
      update((current) => ({ ...current, spends: [...without(current.spends, spend.id), spend] })),
    forgetSpend: (id) => update((current) => ({ ...current, spends: without(current.spends, id) })),
  };
}

let pageSpendingStore: SpendingStore | undefined;

export function getPageSpendingStore(): SpendingStore {
  pageSpendingStore ??= createSpendingStore(() => window.localStorage, Date.now);
  return pageSpendingStore;
}

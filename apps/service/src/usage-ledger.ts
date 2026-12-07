import { createHmac } from "node:crypto";

export type CapRefusalCode = "MODEL_CAP_REACHED" | "DAILY_CAP_REACHED";
/** One client holds too many unpaid challenges; it is not a cap, so other clients are not affected. */
export type UnpaidRefusalCode = "TOO_MANY_UNPAID";
export type FreeTryRefusalCode =
  "FREE_TRIES_EXHAUSTED" | "FREE_TRY_POOL_EXHAUSTED" | "FREE_TRY_MODEL_ONLY";

/** Every cap counts uses (one chat message or one image), not money. */
export type LedgerLimits = {
  readonly freeTriesPerDevicePerDay: number;
  readonly freeTryDailyCap: number;
  readonly freeTryModel: string;
  readonly modelDailyCaps: ReadonlyMap<string, number>;
  readonly defaultModelDailyCap: number;
  readonly globalDailyCap: number;
  readonly maxDevicesPerDay: number;
  /** Unpaid challenges one client address may hold at once, so one client cannot fill a cap alone. */
  readonly unpaidChallengesPerClient: number;
};

export type ModelUses = { readonly paid: number; readonly free: number };
export type UsageState = {
  /** UTC day `YYYY-MM-DD` to model to counts. */
  readonly days: Readonly<Record<string, Readonly<Record<string, ModelUses>>>>;
  /** Free tries used today per device hash; the day it belongs to travels with it. */
  readonly devices: { readonly day: string; readonly counts: Readonly<Record<string, number>> };
};

export type Reserve =
  | { readonly ok: true }
  | { readonly refuse: CapRefusalCode | UnpaidRefusalCode; readonly resumesAtMs: number };

export type FreeTry =
  | { readonly ok: { readonly remaining: number } }
  | { readonly refuse: FreeTryRefusalCode | CapRefusalCode; readonly resumesAtMs: number }
  | { readonly wait: "SERVICE_BUSY" };

export type CapStanding = {
  readonly cap: number;
  /** Uses counted today: paid and served, or free and served. */
  readonly used: number;
  /** Units held today by challenges not yet paid; they count against the cap until paid or lapsed. */
  readonly reserved: number;
  /** What a new request can still take: `cap - used - reserved`, never below zero. */
  readonly remaining: number;
};
export type DaySnapshot = {
  readonly day: string;
  readonly paidUses: number;
  readonly freeUses: number;
  readonly models: Readonly<
    Record<string, { readonly paidUses: number; readonly freeUses: number }>
  >;
};
export type UsageSnapshot = {
  readonly today: string;
  readonly resumesAtMs: number;
  readonly days: readonly DaySnapshot[];
  readonly caps: {
    readonly global: CapStanding;
    readonly freeTryPool: CapStanding;
    readonly models: Readonly<Record<string, CapStanding>>;
  };
};

/** What the gate and the image jobs need: reserve at the challenge, commit or release later. */
export type UsageBudget = {
  /**
   * Holds one unit for `model` until `expiresAtMs`, a commit or a release. Idempotent per token id.
   * `client` is the caller's address: it may hold at most `unpaidChallengesPerClient` units at once.
   */
  readonly reserve: (
    model: string,
    tokenIdHex: string,
    expiresAtMs: number,
    nowMs: number,
    client?: string,
  ) => Reserve;
  readonly release: (tokenIdHex: string) => void;
  /** Never refuses: the use was paid, so it is counted even past a cap. */
  readonly commit: (tokenIdHex: string, model: string, nowMs: number) => void;
};

export type UsageLedger = UsageBudget & {
  readonly limits: LedgerLimits;
  readonly takeFreeTry: (deviceHash: string, model: string, nowMs: number) => FreeTry;
  readonly refundFreeTry: (deviceHash: string, model: string, nowMs: number) => void;
  readonly snapshot: (nowMs: number, days: number) => UsageSnapshot;
  readonly exportState: () => UsageState;
};

const DAY_MS = 86_400_000;
const DEVICE_HASH_BYTES = 16;

export const dayOf = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);
export const nextUtcMidnightMs = (nowMs: number): number =>
  (Math.floor(nowMs / DAY_MS) + 1) * DAY_MS;

/** Only this hash is stored, never the id the client sent. */
export function hashDevice(l402RootKey: Uint8Array, deviceId: string): string {
  return (
    createHmac("sha256", l402RootKey)
      // A NUL cannot occur in an id, so the label and the id never run together.
      .update(`free-try-device-v1\0${deviceId}`)
      .digest()
      .subarray(0, DEVICE_HASH_BYTES)
      .toString("hex")
  );
}

type Counts = { paid: number; free: number };
type Reservation = {
  readonly model: string;
  /** The UTC day it was made: it counts against that day's caps only. */
  readonly day: string;
  readonly expiresAtMs: number;
  readonly client: string | undefined;
};

export function createUsageLedger(options: {
  readonly limits: LedgerLimits;
  readonly state?: UsageState;
  /** Throws when the state cannot be saved. */
  readonly persist?: (state: UsageState) => void;
  readonly onPersistError?: (error: unknown) => void;
}): UsageLedger {
  const { limits, persist, onPersistError } = options;
  const days = new Map<string, Map<string, Counts>>();
  for (const [day, models] of Object.entries(options.state?.days ?? {})) {
    days.set(day, new Map(Object.entries(models).map(([model, uses]) => [model, { ...uses }])));
  }
  let deviceDay = options.state?.devices.day ?? "";
  const devices = new Map<string, number>(Object.entries(options.state?.devices.counts ?? {}));
  const reservations = new Map<string, Reservation>();

  const modelCap = (model: string): number =>
    limits.modelDailyCaps.get(model) ?? limits.defaultModelDailyCap;

  function counts(day: string, model: string): Counts {
    let models = days.get(day);
    if (models === undefined) {
      models = new Map();
      days.set(day, models);
    }
    let uses = models.get(model);
    if (uses === undefined) {
      uses = { paid: 0, free: 0 };
      models.set(model, uses);
    }
    return uses;
  }

  function rollDevices(day: string): void {
    if (deviceDay === day) return;
    deviceDay = day;
    devices.clear();
  }

  function dropLapsed(nowMs: number): void {
    for (const [tokenIdHex, reservation] of reservations) {
      if (reservation.expiresAtMs <= nowMs) reservations.delete(tokenIdHex);
    }
  }

  function dayTotals(day: string): { paid: number; free: number } {
    const total = { paid: 0, free: 0 };
    for (const uses of days.get(day)?.values() ?? []) {
      total.paid += uses.paid;
      total.free += uses.free;
    }
    return total;
  }

  // A reservation made before UTC midnight does not count against the new day: caps reset on time.
  function reservedOn(day: string, model?: string): number {
    let count = 0;
    for (const reservation of reservations.values()) {
      if (reservation.day === day && (model === undefined || reservation.model === model)) {
        count += 1;
      }
    }
    return count;
  }

  /** When the client's oldest unpaid challenge lapses, or undefined while it is under its limit. */
  function clientFullUntil(client: string): number | undefined {
    let held = 0;
    let firstLapseMs = Number.POSITIVE_INFINITY;
    for (const reservation of reservations.values()) {
      if (reservation.client !== client) continue;
      held += 1;
      firstLapseMs = Math.min(firstLapseMs, reservation.expiresAtMs);
    }
    return held >= limits.unpaidChallengesPerClient ? firstLapseMs : undefined;
  }

  function capRefusal(model: string, day: string): CapRefusalCode | undefined {
    const modelUses = days.get(day)?.get(model);
    const modelTotal = (modelUses?.paid ?? 0) + (modelUses?.free ?? 0);
    if (modelTotal + reservedOn(day, model) >= modelCap(model)) {
      return "MODEL_CAP_REACHED";
    }
    const total = dayTotals(day);
    if (total.paid + total.free + reservedOn(day) >= limits.globalDailyCap) {
      return "DAILY_CAP_REACHED";
    }
    return undefined;
  }

  function exportState(): UsageState {
    return {
      days: Object.fromEntries(
        [...days].map(([day, models]) => [
          day,
          Object.fromEntries([...models].map(([model, uses]) => [model, { ...uses }])),
        ]),
      ),
      devices: { day: deviceDay, counts: Object.fromEntries(devices) },
    };
  }

  function save(): void {
    if (persist !== undefined) persist(exportState());
  }

  // A paid use is already served: a lost write is reported, never turned into a failure.
  function saveAfterPaid(): void {
    try {
      save();
    } catch (error) {
      onPersistError?.(error);
    }
  }

  function undoFreeTry(deviceHash: string, model: string, nowMs: number): void {
    const day = dayOf(nowMs);
    const uses = counts(day, model);
    uses.free = Math.max(0, uses.free - 1);
    if (deviceDay !== day) return;
    const used = devices.get(deviceHash) ?? 0;
    if (used > 1) devices.set(deviceHash, used - 1);
    else devices.delete(deviceHash);
  }

  function standing(cap: number, used: number, reserved: number): CapStanding {
    return { cap, used, reserved, remaining: Math.max(0, cap - used - reserved) };
  }

  return {
    limits,

    reserve(model, tokenIdHex, expiresAtMs, nowMs, client) {
      dropLapsed(nowMs);
      if (reservations.has(tokenIdHex)) return { ok: true };
      // Checked before the caps: a client over its own limit is told to pay or wait, not that
      // service is paused for everyone.
      const clientResumesAtMs = client === undefined ? undefined : clientFullUntil(client);
      if (clientResumesAtMs !== undefined) {
        return { refuse: "TOO_MANY_UNPAID", resumesAtMs: clientResumesAtMs };
      }
      const day = dayOf(nowMs);
      const refuse = capRefusal(model, day);
      if (refuse !== undefined) return { refuse, resumesAtMs: nextUtcMidnightMs(nowMs) };
      reservations.set(tokenIdHex, { model, day, expiresAtMs, client });
      return { ok: true };
    },

    release(tokenIdHex) {
      reservations.delete(tokenIdHex);
    },

    commit(tokenIdHex, model, nowMs) {
      reservations.delete(tokenIdHex);
      counts(dayOf(nowMs), model).paid += 1;
      saveAfterPaid();
    },

    takeFreeTry(deviceHash, model, nowMs) {
      const day = dayOf(nowMs);
      const resumesAtMs = nextUtcMidnightMs(nowMs);
      dropLapsed(nowMs);
      rollDevices(day);
      if (model !== limits.freeTryModel) return { refuse: "FREE_TRY_MODEL_ONLY", resumesAtMs };
      const used = devices.get(deviceHash) ?? 0;
      if (used >= limits.freeTriesPerDevicePerDay) {
        return { refuse: "FREE_TRIES_EXHAUSTED", resumesAtMs };
      }
      // Fail closed when too many devices are tracked: the table must stay bounded.
      const isNewDevice = !devices.has(deviceHash);
      if (
        dayTotals(day).free >= limits.freeTryDailyCap ||
        (isNewDevice && devices.size >= limits.maxDevicesPerDay)
      ) {
        return { refuse: "FREE_TRY_POOL_EXHAUSTED", resumesAtMs };
      }
      const refuse = capRefusal(model, day);
      if (refuse !== undefined) return { refuse, resumesAtMs };
      devices.set(deviceHash, used + 1);
      counts(day, model).free += 1;
      try {
        save();
      } catch (error) {
        onPersistError?.(error);
        undoFreeTry(deviceHash, model, nowMs);
        return { wait: "SERVICE_BUSY" };
      }
      return { ok: { remaining: limits.freeTriesPerDevicePerDay - used - 1 } };
    },

    refundFreeTry(deviceHash, model, nowMs) {
      undoFreeTry(deviceHash, model, nowMs);
      saveAfterPaid();
    },

    snapshot(nowMs, dayCount) {
      dropLapsed(nowMs);
      const today = dayOf(nowMs);
      const wanted = Array.from({ length: dayCount }, (_, back) => dayOf(nowMs - back * DAY_MS));
      const todayTotals = dayTotals(today);
      const todayModels = new Set([
        limits.freeTryModel,
        ...limits.modelDailyCaps.keys(),
        ...(days.get(today)?.keys() ?? []),
        ...[...reservations.values()]
          .filter((reservation) => reservation.day === today)
          .map((reservation) => reservation.model),
      ]);
      return {
        today,
        resumesAtMs: nextUtcMidnightMs(nowMs),
        days: wanted.map((day) => {
          const total = dayTotals(day);
          return {
            day,
            paidUses: total.paid,
            freeUses: total.free,
            models: Object.fromEntries(
              [...(days.get(day) ?? [])].map(([model, uses]) => [
                model,
                { paidUses: uses.paid, freeUses: uses.free },
              ]),
            ),
          };
        }),
        caps: {
          global: standing(
            limits.globalDailyCap,
            todayTotals.paid + todayTotals.free,
            reservedOn(today),
          ),
          // A free try is counted at once and never reserved.
          freeTryPool: standing(limits.freeTryDailyCap, todayTotals.free, 0),
          models: Object.fromEntries(
            [...todayModels].map((model) => {
              const uses = days.get(today)?.get(model);
              return [
                model,
                standing(
                  modelCap(model),
                  (uses?.paid ?? 0) + (uses?.free ?? 0),
                  reservedOn(today, model),
                ),
              ];
            }),
          ),
        },
      };
    },

    exportState,
  };
}

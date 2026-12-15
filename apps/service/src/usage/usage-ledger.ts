import { createHmac } from "node:crypto";
import type { UsageWriter } from "#src/usage/usage-writer.ts";

/** SERVICE_PAUSED: new uses wait, for example while the AI provider's credit is low. */
export type CapRefusalCode = "MODEL_CAP_REACHED" | "DAILY_CAP_REACHED" | "SERVICE_PAUSED";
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
  /**
   * Called once the invoice exists, before it is handed out: it can outlive the first reservation
   * (a retry may issue it minutes later). Keeps a held unit until at least `expiresAtMs`. If the
   * unit had lapsed, it is taken again only if the caps and the client's limit allow, as in
   * `reserve`; on a refusal the invoice must not be handed out.
   */
  readonly extend: (
    model: string,
    tokenIdHex: string,
    expiresAtMs: number,
    nowMs: number,
    client?: string,
  ) => Reserve;
  /**
   * The invoice is paid (an image hold is Received): the unit still counts against the cap, but no
   * longer against the client's limit of unpaid challenges. `holdUntilMs` keeps it held at least
   * that long, for a paid image until its job ends.
   */
  readonly markPaid: (tokenIdHex: string, holdUntilMs?: number) => void;
  readonly release: (tokenIdHex: string) => void;
  /**
   * Never refuses: the use was paid, so it is counted even past a cap. It counts on the UTC day its
   * unit was reserved, the day whose cap held it, or today when there was none.
   */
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
export function hashDevice(f402RootKey: Uint8Array, deviceId: string): string {
  return (
    createHmac("sha256", f402RootKey)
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
  /** The UTC day it was made: it counts against that day's caps only, and its use counts on it. */
  readonly day: string;
  expiresAtMs: number;
  /** Who holds it unpaid; cleared once paid, so a paid unit never counts as an open challenge. */
  client: string | undefined;
};

export function createUsageLedger(options: {
  readonly limits: LedgerLimits;
  readonly state?: UsageState;
  /** Saves the counts in the background after each change; without it they live in memory only. */
  readonly persistence?: Pick<UsageWriter, "request" | "isFailing">;
  /** When new uses may start again, or undefined while they may; a held reservation goes on. */
  readonly pausedUntil?: (nowMs: number) => number | undefined;
}): UsageLedger {
  const { limits, persistence } = options;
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

  // Never waits for the disk: the writer saves in the background and reports its own failures.
  function save(): void {
    persistence?.request();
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

  // Takes a unit if the client's limit and the caps allow; idempotent per token id.
  function take(
    model: string,
    tokenIdHex: string,
    expiresAtMs: number,
    nowMs: number,
    client: string | undefined,
  ): Reserve {
    dropLapsed(nowMs);
    if (reservations.has(tokenIdHex)) return { ok: true };
    // Checked before the caps: a client over its own limit is told to pay or wait, not that
    // service is paused for everyone.
    const clientResumesAtMs = client === undefined ? undefined : clientFullUntil(client);
    if (clientResumesAtMs !== undefined) {
      return { refuse: "TOO_MANY_UNPAID", resumesAtMs: clientResumesAtMs };
    }
    const pausedUntilMs = options.pausedUntil?.(nowMs);
    if (pausedUntilMs !== undefined)
      return { refuse: "SERVICE_PAUSED", resumesAtMs: pausedUntilMs };
    const day = dayOf(nowMs);
    const refuse = capRefusal(model, day);
    if (refuse !== undefined) return { refuse, resumesAtMs: nextUtcMidnightMs(nowMs) };
    reservations.set(tokenIdHex, { model, day, expiresAtMs, client });
    return { ok: true };
  }

  function standing(cap: number, used: number, reserved: number): CapStanding {
    return { cap, used, reserved, remaining: Math.max(0, cap - used - reserved) };
  }

  return {
    limits,

    reserve(model, tokenIdHex, expiresAtMs, nowMs, client) {
      return take(model, tokenIdHex, expiresAtMs, nowMs, client);
    },

    extend(model, tokenIdHex, expiresAtMs, nowMs, client) {
      dropLapsed(nowMs);
      const held = reservations.get(tokenIdHex);
      if (held === undefined) return take(model, tokenIdHex, expiresAtMs, nowMs, client);
      held.expiresAtMs = Math.max(held.expiresAtMs, expiresAtMs);
      return { ok: true };
    },

    markPaid(tokenIdHex, holdUntilMs) {
      const held = reservations.get(tokenIdHex);
      if (held === undefined) return;
      held.client = undefined;
      if (holdUntilMs !== undefined) held.expiresAtMs = Math.max(held.expiresAtMs, holdUntilMs);
    },

    release(tokenIdHex) {
      reservations.delete(tokenIdHex);
    },

    commit(tokenIdHex, model, nowMs) {
      const day = reservations.get(tokenIdHex)?.day ?? dayOf(nowMs);
      reservations.delete(tokenIdHex);
      counts(day, model).paid += 1;
      // A paid use is counted even when the last write failed: it was already served.
      save();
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
      const pausedUntilMs = options.pausedUntil?.(nowMs);
      if (pausedUntilMs !== undefined) {
        return { refuse: "SERVICE_PAUSED", resumesAtMs: pausedUntilMs };
      }
      const refuse = capRefusal(model, day);
      if (refuse !== undefined) return { refuse, resumesAtMs };
      // Fail closed, but only when a try would be given: while the counts cannot be saved, a restart
      // would forget it. Checked last, so a device with no tries left still learns it can pay.
      if (persistence?.isFailing() === true) return { wait: "SERVICE_BUSY" };
      devices.set(deviceHash, used + 1);
      counts(day, model).free += 1;
      save();
      return { ok: { remaining: limits.freeTriesPerDevicePerDay - used - 1 } };
    },

    refundFreeTry(deviceHash, model, nowMs) {
      undoFreeTry(deviceHash, model, nowMs);
      save();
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

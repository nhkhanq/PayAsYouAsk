import { readFileSync } from "node:fs";
import { FEE_RATE_PPM_DENOMINATOR } from "@payasyouask/core";
import type { Channel } from "@payasyouask/fiber";
import { classifyChannel, OPENING_STATES } from "#src/channels/channel-summary.ts";
import { writeVoucherFile, type VoucherFileWriter } from "#src/vouchers/voucher-store.ts";

/** Rise of user channels' `local_balance`, in shannons, per fee rate in millionths. */
type RisesByRate = ReadonlyMap<bigint, bigint>;

/**
 * Routing fees estimated from successive `list_channels` snapshots: fnn 0.10.1 has no forwarding
 * history (RPC README, method list), so the kit records how much its user channels rose and
 * converts that at the fee rate of its channels to the service.
 */
export type FeeLedgerState = {
  readonly startedAtMs: number | undefined;
  /** `local_balance` of ready and closing user channels at the last snapshot. */
  readonly balances: ReadonlyMap<string, bigint>;
  /** Every user channel ever tracked; never shrinks, so a channel coming back is not taken as new. */
  readonly seenChannelIds: ReadonlySet<string>;
  /** Every user channel seen while it was opening; never shrinks. */
  readonly openingChannelIds: ReadonlySet<string>;
  /** The last rate read from a channel to the service, for a snapshot that has none. */
  readonly feeRatePpm: bigint | undefined;
  /** Raw rises per UTC day (`YYYY-MM-DD`), kept per rate so fees are rounded once, at reading. */
  readonly days: ReadonlyMap<string, RisesByRate>;
};

export type FeeTotals = {
  readonly todayShannons: bigint;
  /** Since Monday 00:00 UTC. */
  readonly weekShannons: bigint;
  readonly totalShannons: bigint;
  /** When recording started; nothing before it is counted. */
  readonly sinceMs: number | undefined;
  readonly isEstimated: true;
};

export type FeeLedger = {
  /** The new totals stay in memory even when the file cannot be written. */
  readonly record: (channels: readonly Channel[], atMs: number) => Promise<void>;
  readonly totals: (nowMs: number) => FeeTotals;
};

export type FeeLedgerErrorCode = "FEE_LEDGER_FILE_CORRUPT" | "FEE_LEDGER_FILE_UNWRITABLE";

export class FeeLedgerError extends Error {
  override readonly name = "FeeLedgerError";
  readonly code: FeeLedgerErrorCode;

  constructor(code: FeeLedgerErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

export const EMPTY_FEE_LEDGER: FeeLedgerState = {
  startedAtMs: undefined,
  balances: new Map(),
  seenChannelIds: new Set(),
  openingChannelIds: new Set(),
  feeRatePpm: undefined,
  days: new Map(),
};

const FILE_VERSION = 2;
const FILE_KEYS = [
  "version",
  "startedAtMs",
  "balances",
  "seenChannelIds",
  "openingChannelIds",
  "feeRatePpm",
  "days",
];
const DAY_MS = 86_400_000;
const CHANNEL_ID_PATTERN = /^0x[0-9a-f]{64}$/;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT_PATTERN = /^\d{1,30}$/;

const dayOf = (nowMs: number): string => new Date(nowMs).toISOString().slice(0, 10);

function weekStartDay(nowMs: number): string {
  const dayStartMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const daysSinceMonday = (new Date(dayStartMs).getUTCDay() + 6) % 7;
  return dayOf(dayStartMs - daysSinceMonday * DAY_MS);
}

/** The forwarder's share of what reached it: it receives amount + fee and keeps the fee. */
export const feeFromRiseShannons = (riseShannons: bigint, feeRatePpm: bigint): bigint =>
  (riseShannons * feeRatePpm) / (FEE_RATE_PPM_DENOMINATOR + feeRatePpm);

// The fee is set on the outbound channel (RPC README, Channel); with several channels to the
// service the lowest rate is used, so the estimate errs low.
function serviceFeeRatePpm(
  channels: readonly Channel[],
  servicePubkey: string,
): bigint | undefined {
  let lowestPpm: bigint | undefined;
  for (const channel of channels) {
    const state = channel.state.state_name;
    if (classifyChannel(channel, servicePubkey) !== "service") continue;
    if (state !== "ChannelReady" && state !== "ShuttingDown") continue;
    const ratePpm = channel.tlc_fee_proportional_millionths;
    if (lowestPpm === undefined || ratePpm < lowestPpm) lowestPpm = ratePpm;
  }
  return lowestPpm;
}

/**
 * Adds the rise of each ready or closing user channel since its last tracked reading; a fall is
 * ignored. Channels that are opening are not tracked: how a balance moves while a channel opens is
 * not verified. A channel tracked for the first time is a baseline, except a one-way user channel
 * the ledger saw opening and never tracked before: its opener funded all of it, so it counts from
 * 0. A two-way channel is never counted from 0, because the kit's node puts a deposit of its own
 * into a two-way channel it accepts. The first snapshot is all baseline.
 */
export function applySnapshot(
  state: FeeLedgerState,
  channels: readonly Channel[],
  servicePubkey: string,
  atMs: number,
): FeeLedgerState {
  const balances = new Map<string, bigint>();
  const seenChannelIds = new Set(state.seenChannelIds);
  const openingChannelIds = new Set(state.openingChannelIds);
  let riseShannons = 0n;
  for (const channel of channels) {
    if (classifyChannel(channel, servicePubkey) !== "user") continue;
    const id = channel.channel_id;
    const stateName = channel.state.state_name;
    if (OPENING_STATES.has(stateName)) {
      openingChannelIds.add(id);
      continue;
    }
    if (stateName !== "ChannelReady" && stateName !== "ShuttingDown") continue;
    const nowShannons = channel.local_balance;
    balances.set(id, nowShannons);
    seenChannelIds.add(id);
    const beforeShannons = state.balances.get(id);
    const isNewOneWay =
      channel.is_one_way && !state.seenChannelIds.has(id) && state.openingChannelIds.has(id);
    const fromShannons = beforeShannons ?? (isNewOneWay ? 0n : undefined);
    if (fromShannons !== undefined && nowShannons > fromShannons) {
      riseShannons += nowShannons - fromShannons;
    }
  }
  const feeRatePpm = serviceFeeRatePpm(channels, servicePubkey) ?? state.feeRatePpm;
  const next = { ...state, balances, seenChannelIds, openingChannelIds, feeRatePpm };
  if (state.startedAtMs === undefined) return { ...next, startedAtMs: atMs };
  // A rise read before any channel to the service was is not counted: no rate is known for it.
  if (riseShannons === 0n || feeRatePpm === undefined) return next;
  const days = new Map(state.days);
  const day = dayOf(atMs);
  const rises = new Map(days.get(day));
  rises.set(feeRatePpm, (rises.get(feeRatePpm) ?? 0n) + riseShannons);
  days.set(day, rises);
  return { ...next, days };
}

function feeOf(buckets: Iterable<RisesByRate>): bigint {
  const risesByRate = new Map<bigint, bigint>();
  for (const bucket of buckets) {
    for (const [ratePpm, rise] of bucket) {
      risesByRate.set(ratePpm, (risesByRate.get(ratePpm) ?? 0n) + rise);
    }
  }
  let feeShannons = 0n;
  for (const [ratePpm, rise] of risesByRate) feeShannons += feeFromRiseShannons(rise, ratePpm);
  return feeShannons;
}

export function feeTotals(state: FeeLedgerState, nowMs: number): FeeTotals {
  const today = dayOf(nowMs);
  const weekStart = weekStartDay(nowMs);
  const week = [...state.days].filter(([day]) => day >= weekStart && day <= today);
  const todayRises = state.days.get(today);
  return {
    todayShannons: todayRises === undefined ? 0n : feeOf([todayRises]),
    weekShannons: feeOf(week.map(([, rises]) => rises)),
    totalShannons: feeOf(state.days.values()),
    sinceMs: state.startedAtMs,
    isEstimated: true,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is string =>
  typeof value === "string" && AMOUNT_PATTERN.test(value);

function corrupt(message: string, cause?: unknown): FeeLedgerError {
  return new FeeLedgerError(
    "FEE_LEDGER_FILE_CORRUPT",
    message,
    cause === undefined ? undefined : { cause },
  );
}

function parseIdSet(value: unknown): Set<string> {
  if (!Array.isArray(value)) {
    throw corrupt("The fee ledger file has a channel list with an unexpected shape");
  }
  const ids = new Set<string>();
  for (const id of value as unknown[]) {
    if (typeof id !== "string" || !CHANNEL_ID_PATTERN.test(id) || ids.has(id)) {
      throw corrupt("The fee ledger file has a channel id with an unexpected shape");
    }
    ids.add(id);
  }
  return ids;
}

function parseDays(value: unknown): Map<string, RisesByRate> {
  if (!isRecord(value)) throw corrupt("The fee ledger file has days with an unexpected shape");
  const days = new Map<string, RisesByRate>();
  for (const [day, rises] of Object.entries(value)) {
    if (!DAY_PATTERN.test(day) || !isRecord(rises)) {
      throw corrupt("The fee ledger file has a day with an unexpected shape");
    }
    const byRate = new Map<bigint, bigint>();
    for (const [ratePpm, rise] of Object.entries(rises)) {
      if (!AMOUNT_PATTERN.test(ratePpm) || !isAmount(rise)) {
        throw corrupt("The fee ledger file has a rise with an unexpected shape");
      }
      byRate.set(BigInt(ratePpm), BigInt(rise));
    }
    days.set(day, byRate);
  }
  return days;
}

function parseState(parsed: unknown): FeeLedgerState {
  // Exactly these keys: a file from another version of the method (with a carry, say) is refused.
  if (
    !isRecord(parsed) ||
    parsed.version !== FILE_VERSION ||
    Object.keys(parsed).length !== FILE_KEYS.length ||
    !FILE_KEYS.every((key) => key in parsed)
  ) {
    throw corrupt("The fee ledger file has an unexpected shape");
  }
  const { startedAtMs, balances, feeRatePpm } = parsed;
  const isStart =
    startedAtMs === null || (Number.isSafeInteger(startedAtMs) && Number(startedAtMs) >= 0);
  if (!isStart || !isRecord(balances) || (feeRatePpm !== null && !isAmount(feeRatePpm))) {
    throw corrupt("The fee ledger file has an unexpected shape");
  }
  const seen = parseIdSet(parsed.seenChannelIds);
  const opening = parseIdSet(parsed.openingChannelIds);
  const userBalances = new Map<string, bigint>();
  for (const [channelId, value] of Object.entries(balances)) {
    if (!CHANNEL_ID_PATTERN.test(channelId) || !isAmount(value) || !seen.has(channelId)) {
      throw corrupt("The fee ledger file has a balance with an unexpected shape");
    }
    userBalances.set(channelId, BigInt(value));
  }
  return {
    startedAtMs: startedAtMs === null ? undefined : Number(startedAtMs),
    balances: userBalances,
    seenChannelIds: seen,
    openingChannelIds: opening,
    feeRatePpm: feeRatePpm === null ? undefined : BigInt(feeRatePpm),
    days: parseDays(parsed.days),
  };
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** A missing file is a first run; anything unreadable stops the start rather than resetting fees. */
export function loadFeeLedger(path: string): FeeLedgerState {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if (isMissing(error)) return EMPTY_FEE_LEDGER;
    throw corrupt("The fee ledger file cannot be read", error);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw corrupt("The fee ledger file is not valid JSON", error);
  }
  return parseState(parsed);
}

function serialize(state: FeeLedgerState): string {
  return JSON.stringify({
    version: FILE_VERSION,
    startedAtMs: state.startedAtMs ?? null,
    balances: Object.fromEntries(
      [...state.balances].map(([channelId, balance]) => [channelId, String(balance)]),
    ),
    seenChannelIds: [...state.seenChannelIds],
    openingChannelIds: [...state.openingChannelIds],
    feeRatePpm: state.feeRatePpm === undefined ? null : String(state.feeRatePpm),
    days: Object.fromEntries(
      [...state.days].map(([day, rises]) => [
        day,
        Object.fromEntries([...rises].map(([ratePpm, rise]) => [String(ratePpm), String(rise)])),
      ]),
    ),
  });
}

/** Records are not queued: the caller never runs two at once. */
export function createFeeLedger(options: {
  readonly path: string;
  readonly state: FeeLedgerState;
  readonly servicePubkey: string;
  readonly write?: VoucherFileWriter;
}): FeeLedger {
  const write = options.write ?? writeVoucherFile;
  let state = options.state;
  return {
    record: async (channels, atMs) => {
      state = applySnapshot(state, channels, options.servicePubkey, atMs);
      try {
        await write(options.path, serialize(state));
      } catch (error) {
        throw new FeeLedgerError(
          "FEE_LEDGER_FILE_UNWRITABLE",
          "The fee ledger file cannot be written",
          { cause: error },
        );
      }
    },
    totals: (nowMs) => feeTotals(state, nowMs),
  };
}

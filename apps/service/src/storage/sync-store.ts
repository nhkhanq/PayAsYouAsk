// A write names the version it replaces, so two devices cannot overwrite each other.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYNC_ID_PATTERN } from "@payasyouask/core";

export type SyncLimits = {
  readonly maxBytes: number;
  readonly maxRecords: number;
  readonly writesPerHour: number;
  /** So one client cannot fill the folder alone. */
  readonly newRecordsPerClientPerDay: number;
};

export const DEFAULT_SYNC_LIMITS: SyncLimits = {
  maxBytes: 2 * 1024 * 1024,
  maxRecords: 5000,
  writesPerHour: 120,
  newRecordsPerClientPerDay: 20,
};

export type SyncRecord = { readonly version: number; readonly bytes: Uint8Array };

export type SyncRefusal =
  | { readonly refuse: "SYNC_VERSION_CONFLICT"; readonly version: number }
  | { readonly refuse: "SYNC_RATE_LIMITED" }
  | { readonly refuse: "SYNC_FULL" };

export type SyncStore = {
  readonly get: (id: string) => SyncRecord | undefined;
  readonly put: (
    id: string,
    baseVersion: number,
    bytes: Uint8Array,
    nowMs: number,
    client?: string,
  ) => { readonly ok: { readonly version: number } } | SyncRefusal;
};

export type SyncFiles = {
  readonly read: (id: string) => SyncRecord | undefined;
  readonly write: (id: string, record: SyncRecord) => void;
  readonly count: () => number;
};

const HEADER_BYTES = 4;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_TRACKED = 10_000;

// Times of recent events per key. Full, it forgets the key longest without one.
function createRecent(windowMs: number) {
  const times = new Map<string, readonly number[]>();
  const of = (key: string, nowMs: number): readonly number[] =>
    (times.get(key) ?? []).filter((atMs) => nowMs - atMs < windowMs);
  return {
    count: (key: string, nowMs: number): number => of(key, nowMs).length,
    add(key: string, nowMs: number): void {
      const kept = [...of(key, nowMs), nowMs];
      times.delete(key);
      const [oldest] = times.keys();
      if (times.size >= MAX_TRACKED && oldest !== undefined) times.delete(oldest);
      times.set(key, kept);
    },
  };
}

export function createSyncFiles(dir: string): SyncFiles {
  const pathOf = (id: string): string => join(dir, `${id}.sync`);
  return {
    read: (id) => {
      if (!SYNC_ID_PATTERN.test(id) || !existsSync(pathOf(id))) return undefined;
      const file = readFileSync(pathOf(id));
      if (file.length < HEADER_BYTES) return undefined;
      return { version: file.readUInt32BE(0), bytes: new Uint8Array(file.subarray(HEADER_BYTES)) };
    },
    write: (id, record) => {
      const file = Buffer.alloc(HEADER_BYTES + record.bytes.length);
      file.writeUInt32BE(record.version, 0);
      file.set(record.bytes, HEADER_BYTES);
      const temporary = `${pathOf(id)}.tmp`;
      writeFileSync(temporary, file, { mode: 0o600 });
      renameSync(temporary, pathOf(id));
    },
    count: () => readdirSync(dir).filter((name) => name.endsWith(".sync")).length,
  };
}

export function createMemorySyncFiles(): SyncFiles {
  const records = new Map<string, SyncRecord>();
  return {
    read: (id) => records.get(id),
    write: (id, record) => {
      records.set(id, record);
    },
    count: () => records.size,
  };
}

export function createSyncStore(options: {
  readonly files: SyncFiles;
  readonly limits?: SyncLimits;
}): SyncStore {
  const { files } = options;
  const limits = options.limits ?? DEFAULT_SYNC_LIMITS;
  const writes = createRecent(HOUR_MS);
  const newRecords = createRecent(DAY_MS);
  let records = files.count();
  return {
    get: (id) => (SYNC_ID_PATTERN.test(id) ? files.read(id) : undefined),
    put: (id, baseVersion, bytes, nowMs, client = "unknown") => {
      if (writes.count(id, nowMs) >= limits.writesPerHour) return { refuse: "SYNC_RATE_LIMITED" };
      const current = files.read(id);
      const version = current?.version ?? 0;
      if (baseVersion !== version) return { refuse: "SYNC_VERSION_CONFLICT", version };
      if (current === undefined) {
        if (newRecords.count(client, nowMs) >= limits.newRecordsPerClientPerDay) {
          return { refuse: "SYNC_RATE_LIMITED" };
        }
        if (records >= limits.maxRecords) return { refuse: "SYNC_FULL" };
      }
      files.write(id, { version: version + 1, bytes });
      if (current === undefined) {
        records += 1;
        newRecords.add(client, nowMs);
      }
      writes.add(id, nowMs);
      return { ok: { version: version + 1 } };
    },
  };
}

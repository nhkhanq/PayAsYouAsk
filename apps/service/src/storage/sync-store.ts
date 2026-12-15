// Sealed sync snapshots, one file per record, named by the SHA-256 of the record's token. The service
// cannot open a snapshot: the key that seals it never leaves the device. A write names the version it
// replaces, so two devices writing at once cannot silently overwrite each other.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SYNC_ID_PATTERN } from "@payasyouask/core";

export type SyncLimits = {
  readonly maxBytes: number;
  readonly maxRecords: number;
  readonly writesPerHour: number;
};

export const DEFAULT_SYNC_LIMITS: SyncLimits = {
  maxBytes: 2 * 1024 * 1024,
  maxRecords: 5000,
  writesPerHour: 120,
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
  ) => { readonly ok: { readonly version: number } } | SyncRefusal;
};

export type SyncFiles = {
  readonly read: (id: string) => SyncRecord | undefined;
  readonly write: (id: string, record: SyncRecord) => void;
  readonly count: () => number;
};

const HEADER_BYTES = 4;
const HOUR_MS = 3_600_000;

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
  const writes = new Map<string, number[]>();
  let records = files.count();
  return {
    get: (id) => (SYNC_ID_PATTERN.test(id) ? files.read(id) : undefined),
    put: (id, baseVersion, bytes, nowMs) => {
      const recent = (writes.get(id) ?? []).filter((atMs) => nowMs - atMs < HOUR_MS);
      if (recent.length >= limits.writesPerHour) return { refuse: "SYNC_RATE_LIMITED" };
      const current = files.read(id);
      const version = current?.version ?? 0;
      if (baseVersion !== version) return { refuse: "SYNC_VERSION_CONFLICT", version };
      if (current === undefined && records >= limits.maxRecords) return { refuse: "SYNC_FULL" };
      files.write(id, { version: version + 1, bytes });
      if (current === undefined) records += 1;
      writes.set(id, [...recent, nowMs]);
      return { ok: { version: version + 1 } };
    },
  };
}

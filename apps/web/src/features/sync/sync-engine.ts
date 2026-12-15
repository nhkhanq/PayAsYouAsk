// One sync: read the sealed snapshot, merge it with this device's items, write the result here, and
// send it back if it changed. A write that crossed another device's is read again and merged again.
import { openSnapshot, sealSnapshot, SYNC_NONCE_BYTES, type SyncKeys } from "@payasyouask/core";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import {
  EMPTY_SNAPSHOT,
  fitSnapshot,
  mergeSnapshots,
  readSnapshot,
  syncedIdsOf,
  type Snapshot,
  type SyncedIds,
} from "#src/features/sync/snapshot.ts";
import { applyChanges, collectItems, type SyncSources } from "#src/features/sync/sync-sources.ts";

/** The service keeps at most 2 MiB a record; a little is left for the seal. */
export const SYNC_MAX_SEALED_BYTES = 2 * 1024 * 1024 - 1024;
const MAX_ATTEMPTS = 3;

export type SyncStatus =
  | { readonly state: "off" }
  | { readonly state: "unavailable" }
  | { readonly state: "syncing" }
  | { readonly state: "synced"; readonly atMs: number; readonly isCut: boolean }
  | {
      readonly state: "error";
      readonly code: "SYNC_UNREACHABLE" | "SYNC_UNREADABLE" | "SYNC_REFUSED";
    };

export type SyncPorts = {
  readonly keys: () => Promise<SyncKeys | undefined>;
  readonly fetch: FetchFn;
  readonly baseUrl: string;
  readonly sources: SyncSources;
  readonly syncedIds: {
    readonly load: (syncId: string) => SyncedIds | undefined;
    readonly save: (syncId: string, ids: SyncedIds) => void;
  };
  readonly nowMs: () => number;
  readonly randomBytes: (size: number) => Uint8Array;
  readonly compress: (bytes: Uint8Array) => Promise<Uint8Array>;
  readonly decompress: (bytes: Uint8Array) => Promise<Uint8Array>;
};

export type SyncEngine = {
  readonly syncNow: () => Promise<SyncStatus>;
  readonly getStatus: () => SyncStatus;
  readonly subscribe: (listener: () => void) => () => void;
};

/** The snapshot as text with its deletions in a fixed order, so two equal snapshots compare equal. */
export function snapshotText(snapshot: Snapshot): string {
  const deleted = Object.fromEntries(
    Object.entries(snapshot.deleted).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return JSON.stringify({ v: 1, items: snapshot.items, deleted });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class SyncRefused extends Error {
  readonly code: "SYNC_UNREACHABLE" | "SYNC_UNREADABLE" | "SYNC_REFUSED";

  constructor(code: "SYNC_UNREACHABLE" | "SYNC_UNREADABLE" | "SYNC_REFUSED") {
    super(code);
    this.code = code;
  }
}

export function createSyncEngine(ports: SyncPorts): SyncEngine {
  let status: SyncStatus = { state: "off" };
  let running: Promise<SyncStatus> | undefined;
  const listeners = new Set<() => void>();
  const setStatus = (next: SyncStatus): SyncStatus => {
    status = next;
    for (const listener of listeners) listener();
    return next;
  };
  const url = `${ports.baseUrl}/v1/sync`;

  async function pull(keys: SyncKeys): Promise<{ version: number; snapshot: Snapshot }> {
    let response: Response;
    try {
      response = await ports.fetch(url, {
        method: "GET",
        headers: { authorization: `Sync ${keys.token}` },
        cache: "no-store",
      });
    } catch {
      throw new SyncRefused("SYNC_UNREACHABLE");
    }
    if (response.status !== 200 && response.status !== 204) {
      throw new SyncRefused(response.status >= 500 ? "SYNC_UNREACHABLE" : "SYNC_REFUSED");
    }
    const version = Number(response.headers.get("x-sync-version") ?? "0");
    if (!Number.isSafeInteger(version) || version < 0) throw new SyncRefused("SYNC_REFUSED");
    if (response.status === 204) return { version, snapshot: EMPTY_SNAPSHOT };
    const sealed = new Uint8Array(await response.arrayBuffer());
    const opened = openSnapshot(keys.sealKey, sealed);
    if (opened === undefined) throw new SyncRefused("SYNC_UNREADABLE");
    let parsed: unknown;
    try {
      parsed = JSON.parse(decoder.decode(await ports.decompress(opened)));
    } catch {
      throw new SyncRefused("SYNC_UNREADABLE");
    }
    const snapshot = readSnapshot(parsed);
    if (snapshot === undefined) throw new SyncRefused("SYNC_UNREADABLE");
    return { version, snapshot };
  }

  async function seal(keys: SyncKeys, snapshot: Snapshot): Promise<Uint8Array> {
    const compressed = await ports.compress(encoder.encode(snapshotText(snapshot)));
    return sealSnapshot(keys.sealKey, compressed, ports.randomBytes(SYNC_NONCE_BYTES));
  }

  // Cut until the sealed snapshot fits; the sealed size is only known after compressing.
  async function fitted(
    keys: SyncKeys,
    snapshot: Snapshot,
  ): Promise<{ sealed: Uint8Array; snapshot: Snapshot; isCut: boolean }> {
    let limit = Number.POSITIVE_INFINITY;
    for (;;) {
      const fit = fitSnapshot(snapshot, (candidate) => snapshotText(candidate).length, limit);
      const sealed = await seal(keys, fit.snapshot);
      if (sealed.length <= SYNC_MAX_SEALED_BYTES) {
        return { sealed, snapshot: fit.snapshot, isCut: fit.isCut };
      }
      limit = Math.floor(snapshotText(fit.snapshot).length * 0.7);
    }
  }

  async function push(keys: SyncKeys, baseVersion: number, sealed: Uint8Array): Promise<boolean> {
    let response: Response;
    try {
      response = await ports.fetch(url, {
        method: "PUT",
        headers: {
          authorization: `Sync ${keys.token}`,
          "content-type": "application/octet-stream",
          "x-sync-base-version": String(baseVersion),
        },
        body: sealed as BodyInit,
      });
    } catch {
      throw new SyncRefused("SYNC_UNREACHABLE");
    }
    if (response.status === 409) return false;
    if (response.status !== 200) {
      throw new SyncRefused(response.status >= 500 ? "SYNC_UNREACHABLE" : "SYNC_REFUSED");
    }
    return true;
  }

  async function run(): Promise<SyncStatus> {
    const keys = await ports.keys();
    if (keys === undefined) return setStatus({ state: "unavailable" });
    setStatus({ state: "syncing" });
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
        const remote = await pull(keys);
        const local = await collectItems(ports.sources);
        const { merged, changes } = mergeSnapshots({
          local,
          remote: remote.snapshot,
          synced: ports.syncedIds.load(keys.syncId),
          nowMs: ports.nowMs(),
        });
        await applyChanges(ports.sources, changes);
        if (snapshotText(merged) === snapshotText(remote.snapshot)) {
          ports.syncedIds.save(keys.syncId, syncedIdsOf(merged));
          return setStatus({ state: "synced", atMs: ports.nowMs(), isCut: false });
        }
        const fit = await fitted(keys, merged);
        if (snapshotText(fit.snapshot) === snapshotText(remote.snapshot)) {
          ports.syncedIds.save(keys.syncId, syncedIdsOf(fit.snapshot));
          return setStatus({ state: "synced", atMs: ports.nowMs(), isCut: true });
        }
        if (await push(keys, remote.version, fit.sealed)) {
          ports.syncedIds.save(keys.syncId, syncedIdsOf(fit.snapshot));
          return setStatus({ state: "synced", atMs: ports.nowMs(), isCut: fit.isCut });
        }
      }
      return setStatus({ state: "error", code: "SYNC_REFUSED" });
    } catch (error) {
      // Anything else failed on this device, such as storage: nothing was sent, try again later.
      return setStatus({
        state: "error",
        code: error instanceof SyncRefused ? error.code : "SYNC_REFUSED",
      });
    }
  }

  return {
    syncNow: () => {
      running ??= run().finally(() => {
        running = undefined;
      });
      return running;
    },
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

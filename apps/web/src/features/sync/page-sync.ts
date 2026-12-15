// Sync on this page: at start, every minute while the page is shown, when it is shown again, and a
// few seconds after a chat, document or workspace changes. It can be turned off on this device.
import { syncKeysOf } from "@payasyouask/core";
import { useSyncExternalStore } from "react";
import { getPageDocumentStore } from "#src/features/agent/agent-documents.ts";
import { getPageBuilderStore } from "#src/features/build/page-builder.ts";
import { getPageChatHistory } from "#src/features/chat/chat-history.ts";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import { getPageNodeStore } from "#src/shared/node/node-runtime.ts";
import { SYNC_KINDS, type SyncedIds } from "#src/features/sync/snapshot.ts";
import {
  createSyncEngine,
  type SyncEngine,
  type SyncStatus,
} from "#src/features/sync/sync-engine.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

const OFF_KEY = "payasyouask.sync.off";
const SYNCED_KEY_PREFIX = "payasyouask.sync.ids.";
const EVERY_MS = 60_000;
const AFTER_CHANGE_MS = 4_000;

async function streamed(bytes: Uint8Array, transform: GenericTransformStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readSyncedIds(text: string | null): SyncedIds | undefined {
  if (text === null) return undefined;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const ids = (kind: string): readonly string[] => {
      const listed = parsed[kind];
      return Array.isArray(listed) ? listed.filter((id) => typeof id === "string") : [];
    };
    return Object.fromEntries(SYNC_KINDS.map((kind) => [kind, ids(kind)])) as unknown as SyncedIds;
  } catch {
    return undefined;
  }
}

export function isSyncOff(): boolean {
  try {
    return window.localStorage.getItem(OFF_KEY) === "1";
  } catch {
    return false;
  }
}

let engine: SyncEngine | undefined;
const OFF_STATUS: SyncStatus = { state: "off" };
const offListeners = new Set<() => void>();

export function getPageSync(): SyncEngine {
  engine ??= createSyncEngine({
    keys: async () => {
      const node = await getPageNodeStore().load();
      return node === undefined ? undefined : syncKeysOf(node.keys.nodeKey);
    },
    fetch: (input, init) => fetch(input, init),
    baseUrl: SERVICE_PROXY_PATH,
    sources: {
      chats: getPageChatHistory().sync,
      documents: getPageDocumentStore().sync,
      workspaces: getPageWorkspaces(),
      projects: getPageBuilderStore(),
    },
    syncedIds: {
      load: (syncId) => {
        try {
          return readSyncedIds(window.localStorage.getItem(SYNCED_KEY_PREFIX + syncId));
        } catch {
          return undefined;
        }
      },
      save: (syncId, ids) => {
        try {
          window.localStorage.setItem(SYNCED_KEY_PREFIX + syncId, JSON.stringify(ids));
        } catch {
          // Not kept: the next sync treats every item as new here, which deletes nothing.
        }
      },
    },
    nowMs: Date.now,
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
    compress: (bytes) => streamed(bytes, new CompressionStream("gzip")),
    decompress: (bytes) => streamed(bytes, new DecompressionStream("gzip")),
  });
  return engine;
}

let hasStarted = false;
let changeTimer: ReturnType<typeof setTimeout> | undefined;

const syncSoon = (): void => {
  if (isSyncOff()) return;
  if (changeTimer !== undefined) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = undefined;
    void getPageSync().syncNow();
  }, AFTER_CHANGE_MS);
};

export function startPageSync(): void {
  if (hasStarted || typeof CompressionStream === "undefined") return;
  hasStarted = true;
  const sync = getPageSync();
  const runIfShown = (): void => {
    if (!isSyncOff() && document.visibilityState === "visible") void sync.syncNow();
  };
  runIfShown();
  setInterval(runIfShown, EVERY_MS);
  document.addEventListener("visibilitychange", runIfShown);
  // A change synced in notifies these too; the merge after it finds nothing new and sends nothing.
  getPageChatHistory().subscribe(syncSoon);
  getPageDocumentStore().subscribe(syncSoon);
  getPageWorkspaces().subscribe(syncSoon);
}

export function setSyncOff(isOff: boolean): void {
  try {
    if (isOff) window.localStorage.setItem(OFF_KEY, "1");
    else window.localStorage.removeItem(OFF_KEY);
  } catch {
    // Not kept past this visit.
  }
  for (const listener of offListeners) listener();
  if (!isOff) void getPageSync().syncNow();
}

const subscribeAll = (listener: () => void): (() => void) => {
  offListeners.add(listener);
  const unsubscribe = getPageSync().subscribe(listener);
  return () => {
    offListeners.delete(listener);
    unsubscribe();
  };
};

const statusNow = (): SyncStatus => (isSyncOff() ? OFF_STATUS : getPageSync().getStatus());

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeAll, statusNow, statusNow);
}

export const PAGE_SYNC_CONTROLS = {
  subscribe: subscribeAll,
  getStatus: statusNow,
  setOff: setSyncOff,
  syncNow: (): void => {
    void getPageSync().syncNow();
  },
};

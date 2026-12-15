// The node keys in IndexedDB.
import type { NodeStore, StoredNode } from "@payasyouask/fiber";
import {
  readPendingChat,
  toStoredPendingChat,
  type PendingChat,
} from "#src/shared/node/pending-chat.ts";
import { readStoredNode, toStoredRecord } from "#src/shared/node/stored-node.ts";
import { readSetupRecord, toSetupRecord, type SetupRecord } from "#src/shared/node/setup-record.ts";
import {
  readBackupMark,
  toBackupMarkRecord,
  type BackupMark,
} from "#src/shared/node/backup-mark.ts";

export const NODE_KEYS_DATABASE_NAME = "payasyouask-node-keys";
const DATABASE_VERSION = 1;
const STORE_NAME = "node";
const RECORD_KEY = "current";
const BACKUP_MARK_KEY = "backup-mark";
// In the keys' own store, so removing the node deletes its redemption progress with it.
const SETUP_KEY = "redeem-setup";
const PENDING_CHAT_KEY = "pending-chat";

export type PageNodeStore = NodeStore & {
  readonly loadBackupMark: () => Promise<BackupMark | undefined>;
  readonly saveBackupMark: (mark: BackupMark) => Promise<void>;
  /**
   * The keys and their mark in one transaction: restored keys are never left unmarked. The old
   * keys' redemption progress goes with them, so the new keys never wait for its money.
   */
  readonly replaceNode: (node: StoredNode, mark: BackupMark) => Promise<void>;
  readonly subscribeBackupMark: (listener: () => void) => () => void;
  readonly loadSetup: () => Promise<SetupRecord | undefined>;
  readonly saveSetup: (record: SetupRecord) => Promise<void>;
  readonly clearSetup: () => Promise<void>;
  readonly loadPendingChat: () => Promise<PendingChat | undefined>;
  readonly savePendingChat: (record: PendingChat) => Promise<void>;
  readonly clearPendingChat: () => Promise<void>;
};

export type NodeStoreErrorCode = "STORED_NODE_UNREADABLE" | "NODE_STORE_UNAVAILABLE";

export class NodeStoreError extends Error {
  override readonly name = "NodeStoreError";
  readonly code: NodeStoreErrorCode;

  constructor(code: NodeStoreErrorCode, message: string, options?: { readonly cause: unknown }) {
    super(message, options);
    this.code = code;
  }
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(
        new NodeStoreError("NODE_STORE_UNAVAILABLE", "IndexedDB request failed", {
          cause: request.error,
        }),
      );
    };
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => {
      resolve();
    };
    const fail = (): void => {
      reject(
        new NodeStoreError("NODE_STORE_UNAVAILABLE", "IndexedDB write failed", {
          cause: transaction.error,
        }),
      );
    };
    transaction.onerror = fail;
    transaction.onabort = fail;
  });
}

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(NODE_KEYS_DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(STORE_NAME);
  };
  return settled(request);
}

async function withDatabase<T>(
  factory: () => IDBFactory,
  action: (database: IDBDatabase) => Promise<T>,
): Promise<T> {
  const database = await openDatabase(factory());
  try {
    return await action(database);
  } finally {
    database.close();
  }
}

export function createIndexedDbNodeStore(factory: () => IDBFactory): PageNodeStore {
  const markListeners = new Set<() => void>();

  function write(
    records: readonly (readonly [string, unknown])[],
    deletes: readonly string[] = [],
  ): Promise<void> {
    return withDatabase(factory, async (database) => {
      const transaction = database.transaction(STORE_NAME, "readwrite", { durability: "strict" });
      const store = transaction.objectStore(STORE_NAME);
      for (const [key, value] of records) store.put(value, key);
      for (const key of deletes) store.delete(key);
      await committed(transaction);
    });
  }

  function notifyMark(): void {
    for (const listener of markListeners) listener();
  }

  return {
    load: () =>
      withDatabase(factory, async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const value: unknown = await settled(transaction.objectStore(STORE_NAME).get(RECORD_KEY));
        if (value === undefined) return undefined;
        const check = readStoredNode(value);
        // Thrown, never replaced: an unreadable record may still hold the keys of a funded channel.
        if ("refuse" in check) {
          throw new NodeStoreError(check.refuse, "the stored node record is unreadable");
        }
        return check.ok;
      }),
    save: (node: StoredNode) => write([[RECORD_KEY, toStoredRecord(node)]]),
    loadBackupMark: () =>
      withDatabase(factory, async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const store = transaction.objectStore(STORE_NAME);
        return readBackupMark(await settled(store.get(BACKUP_MARK_KEY)));
      }),
    async saveBackupMark(mark) {
      await write([[BACKUP_MARK_KEY, toBackupMarkRecord(mark)]]);
      notifyMark();
    },
    async replaceNode(node, mark) {
      await write(
        [
          [RECORD_KEY, toStoredRecord(node)],
          [BACKUP_MARK_KEY, toBackupMarkRecord(mark)],
        ],
        [SETUP_KEY, PENDING_CHAT_KEY],
      );
      notifyMark();
    },
    subscribeBackupMark(listener) {
      markListeners.add(listener);
      return () => {
        markListeners.delete(listener);
      };
    },
    loadSetup: () =>
      withDatabase(factory, async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const store = transaction.objectStore(STORE_NAME);
        return readSetupRecord(await settled(store.get(SETUP_KEY)));
      }),
    saveSetup: (record) => write([[SETUP_KEY, toSetupRecord(record)]]),
    clearSetup: () => write([], [SETUP_KEY]),
    loadPendingChat: () =>
      withDatabase(factory, async (database) => {
        const transaction = database.transaction(STORE_NAME, "readonly");
        const store = transaction.objectStore(STORE_NAME);
        return readPendingChat(await settled(store.get(PENDING_CHAT_KEY)));
      }),
    savePendingChat: (record) => write([[PENDING_CHAT_KEY, toStoredPendingChat(record)]]),
    clearPendingChat: () => write([], [PENDING_CHAT_KEY]),
  };
}

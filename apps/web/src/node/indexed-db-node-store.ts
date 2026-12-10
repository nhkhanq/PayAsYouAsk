// The node keys in IndexedDB. No unit test: jsdom has no IndexedDB; a recorded run covers it.
import type { NodeStore, StoredNode } from "@payasyouask/fiber";
import { readStoredNode, toStoredRecord } from "#src/node/stored-node.ts";

export const NODE_KEYS_DATABASE_NAME = "payasyouask-node-keys";
const DATABASE_VERSION = 1;
const STORE_NAME = "node";
const RECORD_KEY = "current";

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

export function createIndexedDbNodeStore(factory: () => IDBFactory): NodeStore {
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
    save: (node: StoredNode) =>
      withDatabase(factory, async (database) => {
        const transaction = database.transaction(STORE_NAME, "readwrite", { durability: "strict" });
        transaction.objectStore(STORE_NAME).put(toStoredRecord(node), RECORD_KEY);
        await committed(transaction);
      }),
  };
}

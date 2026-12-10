// Puts backed-up keys in place of the browser's own, only when the keys replaced hold nothing.
import { constantTimeEqual, type KeyBackupRefusalCode, type NodeKeys } from "@payasyouask/core";
import type { NodeLockResult, StoredNode } from "@payasyouask/fiber";
import type { PageNodeStore } from "#src/node/indexed-db-node-store.ts";
import { RESERVED_DATABASE_PREFIXES } from "#src/node/stored-node.ts";
import { openBackupFile } from "#src/wallet/key-backup-file.ts";

export type RestoreRefusalCode =
  "RESTORE_CHANNEL_EXISTS" | "RESTORE_FUNDS_PRESENT" | "RESTORE_FUNDS_UNKNOWN";
export type RestoreResult =
  { readonly ok: "RESTORED" | "ALREADY_THESE_KEYS" } | { readonly refuse: RestoreRefusalCode };

export type RestoreStore = Pick<PageNodeStore, "load" | "replaceNode" | "saveBackupMark">;

export type RestoreNodeKeysInput = {
  readonly store: RestoreStore;
  readonly keys: NodeKeys;
  readonly newDatabasePrefix: () => string;
  readonly readOnChainShannons: (keys: NodeKeys) => Promise<bigint>;
};

export class RestoreKeysError extends Error {
  override readonly name = "RestoreKeysError";
  readonly code = "RESTORE_PREFIX_REUSED";
}

function sameKeys(a: NodeKeys, b: NodeKeys): boolean {
  return constantTimeEqual(a.nodeKey, b.nodeKey) && constantTimeEqual(a.ckbKey, b.ckbKey);
}

async function refusalFor(
  stored: StoredNode,
  readOnChainShannons: (keys: NodeKeys) => Promise<bigint>,
): Promise<RestoreRefusalCode | undefined> {
  if (stored.knownChannels.length > 0) return "RESTORE_CHANNEL_EXISTS";
  try {
    return (await readOnChainShannons(stored.keys)) > 0n ? "RESTORE_FUNDS_PRESENT" : undefined;
  } catch {
    // Converted to a refusal: an unreadable balance may hide money, so nothing is replaced.
    return "RESTORE_FUNDS_UNKNOWN";
  }
}

// A fresh prefix and no known channels: the restored node dials no one with the old channels' key.
export async function restoreNodeKeys(input: RestoreNodeKeysInput): Promise<RestoreResult> {
  const { store, keys } = input;
  const stored = await store.load();
  if (stored !== undefined && sameKeys(stored.keys, keys)) {
    await store.saveBackupMark({ databasePrefix: stored.databasePrefix });
    return { ok: "ALREADY_THESE_KEYS" };
  }
  const refusal = stored && (await refusalFor(stored, input.readOnChainShannons));
  if (refusal !== undefined) return { refuse: refusal };
  const databasePrefix = input.newDatabasePrefix();
  if (
    databasePrefix === stored?.databasePrefix ||
    RESERVED_DATABASE_PREFIXES.includes(databasePrefix)
  ) {
    throw new RestoreKeysError("the restored node needs a storage prefix of its own");
  }
  await store.replaceNode({ keys, databasePrefix, knownChannels: [] }, { databasePrefix });
  return { ok: "RESTORED" };
}

export type RestoreFromFileInput = Omit<RestoreNodeKeysInput, "keys"> & {
  readonly bytes: Uint8Array;
  readonly password: string;
  readonly stopNode: () => Promise<void>;
  readonly lockStore: () => Promise<NodeLockResult>;
};

export type RestoreFromFileResult =
  RestoreResult | { readonly refuse: KeyBackupRefusalCode | "NODE_IN_OTHER_TAB" };

// Decrypt, stop the node, hold the key-store lock, check, replace. The caller reloads on success.
export async function restoreFromBackupFile(
  input: RestoreFromFileInput,
): Promise<RestoreFromFileResult> {
  const opened = await openBackupFile(input.bytes, input.password);
  if ("refuse" in opened) return opened;
  const keys = opened.ok;
  try {
    await input.stopNode();
    const lock = await input.lockStore();
    if ("refuse" in lock) return lock;
    try {
      return await restoreNodeKeys({ ...input, keys });
    } finally {
      lock.ok.release();
    }
  } finally {
    keys.nodeKey.fill(0);
    keys.ckbKey.fill(0);
  }
}

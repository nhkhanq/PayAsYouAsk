// Puts backed-up keys in place of the browser's own, only when the keys replaced hold nothing.
import { constantTimeEqual, type KeyBackupRefusalCode, type NodeKeys } from "@payasyouask/core";
import type { NodeLockResult, StoredNode } from "@payasyouask/fiber";
import type { PageNodeStore } from "#src/shared/node/indexed-db-node-store.ts";
import { RESERVED_DATABASE_PREFIXES } from "#src/shared/node/stored-node.ts";
import { isSetupInFlight, type SetupRecord } from "#src/shared/node/setup-record.ts";
import { openBackupFile } from "#src/features/wallet/key-backup-file.ts";

export type RestoreRefusalCode =
  | "RESTORE_CHANNEL_EXISTS"
  | "RESTORE_FUNDS_PRESENT"
  | "RESTORE_FUNDS_UNKNOWN"
  | "RESTORE_SETUP_IN_PROGRESS"
  | "RESTORE_SETUP_STOPPED_TRANSFER"
  | "RESTORE_SETUP_STOPPED_OPEN";
export type RestoreResult =
  { readonly ok: "RESTORED" | "ALREADY_THESE_KEYS" } | { readonly refuse: RestoreRefusalCode };

export type RestoreStore = Pick<
  PageNodeStore,
  "load" | "loadSetup" | "replaceNode" | "saveBackupMark"
>;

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
  store: RestoreStore,
  readOnChainShannons: (keys: NodeKeys) => Promise<bigint>,
): Promise<RestoreRefusalCode | undefined> {
  if (stored.knownChannels.length > 0) return "RESTORE_CHANNEL_EXISTS";
  const setupRefusal = await setupRefusalFor(store);
  if (setupRefusal !== undefined) return setupRefusal;
  try {
    return (await readOnChainShannons(stored.keys)) > 0n ? "RESTORE_FUNDS_PRESENT" : undefined;
  } catch {
    // Converted to a refusal: an unreadable balance may hide money, so nothing is replaced.
    return "RESTORE_FUNDS_UNKNOWN";
  }
}

// A redemption's money may be on its way to these keys, or locked in a channel not yet known.
async function setupRefusalFor(store: RestoreStore): Promise<RestoreRefusalCode | undefined> {
  let setup: SetupRecord | undefined;
  try {
    setup = await store.loadSetup();
  } catch {
    // Converted to a refusal: unreadable progress may hide money on its way, so nothing is replaced.
    return "RESTORE_FUNDS_UNKNOWN";
  }
  // A stopped setup counts until the node has settled it against the chain and its channels.
  if (isSetupInFlight(setup)) {
    if (setup?.isDiscarded !== true) return "RESTORE_SETUP_IN_PROGRESS";
    return setup.step === "transfer"
      ? "RESTORE_SETUP_STOPPED_TRANSFER"
      : "RESTORE_SETUP_STOPPED_OPEN";
  }
  return undefined;
}

// A fresh prefix and no known channels: the restored node dials no one with the old channels' key.
export async function restoreNodeKeys(input: RestoreNodeKeysInput): Promise<RestoreResult> {
  const { store, keys } = input;
  const stored = await store.load();
  if (stored !== undefined && sameKeys(stored.keys, keys)) {
    await store.saveBackupMark({ databasePrefix: stored.databasePrefix });
    return { ok: "ALREADY_THESE_KEYS" };
  }
  const refusal = stored && (await refusalFor(stored, store, input.readOnChainShannons));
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

// Decrypt, check the setup, stop the node, hold the key-store lock, check, replace. The caller
// reloads on success.
export async function restoreFromBackupFile(
  input: RestoreFromFileInput,
): Promise<RestoreFromFileResult> {
  const opened = await openBackupFile(input.bytes, input.password);
  if ("refuse" in opened) return opened;
  const keys = opened.ok;
  try {
    // Checked before the node stops, as removal does: refused, the node keeps running and keeps
    // settling the setup. Checked again under the lock, since the setup may change meanwhile.
    const stored = await input.store.load();
    const early =
      stored === undefined || sameKeys(stored.keys, keys)
        ? undefined
        : await setupRefusalFor(input.store);
    if (early !== undefined) return { refuse: early };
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

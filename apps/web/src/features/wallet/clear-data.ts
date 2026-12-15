// Removes the node from this browser: fiber-js's databases first, the keys last.
import type { Channel, NodeLockResult } from "@payasyouask/fiber";
import { NODE_KEYS_DATABASE_NAME } from "#src/shared/node/indexed-db-node-store.ts";
import { isSetupInFlight, type SetupRecord } from "#src/shared/node/setup-record.ts";

export type ClearCheck =
  | { readonly refuse: "CLEAR_CHANNEL_OPEN" }
  | { readonly ok: true; readonly warn?: "CLEAR_NO_BACKUP" };

export type DatabaseFactory = Pick<IDBFactory, "databases" | "deleteDatabase">;

export type ClearDataErrorCode = "CLEAR_DELETE_UNCONFIRMED" | "CLEAR_DELETE_FAILED";

export const BLOCKED_DELETE_WAIT_MS = 10_000;

export class ClearDataError extends Error {
  override readonly name = "ClearDataError";
  readonly code: ClearDataErrorCode;

  constructor(code: ClearDataErrorCode, message: string, options?: { readonly cause: unknown }) {
    super(message, options);
    this.code = code;
  }
}

// A force-closed channel waits for this node's data to settle the user's share
// (channel-lifecycle.mdx:120): until then, removing the data loses it, even with a backup.
const isSettled = (channel: Channel): boolean =>
  channel.state.state_name === "Closed" &&
  !channel.state.state_flags.includes("WAITING_ONCHAIN_SETTLEMENT");

export function checkClearData(input: {
  readonly channels: readonly Channel[];
  readonly hasBackup: boolean;
}): ClearCheck {
  if (!input.channels.every(isSettled)) return { refuse: "CLEAR_CHANNEL_OPEN" };
  return input.hasBackup ? { ok: true } : { ok: true, warn: "CLEAR_NO_BACKUP" };
}

// A blocked delete stays queued and runs once the other connections close: wait for its end.
function deleted(request: IDBOpenDBRequest, name: string, blockedWaitMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(
        new ClearDataError("CLEAR_DELETE_FAILED", `could not delete ${name}`, {
          cause: request.error,
        }),
      );
    };
    request.onblocked = () => {
      timer ??= setTimeout(() => {
        reject(new ClearDataError("CLEAR_DELETE_UNCONFIRMED", `${name} is still open`));
      }, blockedWaitMs);
    };
  });
}

// The database names fiber-js 0.10.1 makes under its prefix are not documented: match the prefix.
export async function deleteFiberDatabases(
  factory: DatabaseFactory,
  databasePrefix: string,
  blockedWaitMs = BLOCKED_DELETE_WAIT_MS,
): Promise<readonly string[]> {
  if (databasePrefix === "") throw new RangeError("databasePrefix must not be empty");
  const names = (await factory.databases())
    .map((database) => database.name)
    .filter((name) => name?.startsWith(databasePrefix) === true) as string[];
  for (const name of names) await deleted(factory.deleteDatabase(name), name, blockedWaitMs);
  return names;
}

export async function clearNodeData(
  factory: DatabaseFactory,
  databasePrefix: string,
  blockedWaitMs = BLOCKED_DELETE_WAIT_MS,
): Promise<void> {
  await deleteFiberDatabases(factory, databasePrefix, blockedWaitMs);
  const keysRequest = factory.deleteDatabase(NODE_KEYS_DATABASE_NAME);
  await deleted(keysRequest, NODE_KEYS_DATABASE_NAME, blockedWaitMs);
}

export type RemoveNodeInput = {
  readonly listChannels: () => Promise<readonly Channel[]>;
  readonly loadSetup: () => Promise<SetupRecord | undefined>;
  readonly stopNode: () => Promise<void>;
  readonly lockStore: () => Promise<NodeLockResult>;
  readonly factory: DatabaseFactory;
  readonly databasePrefix: string;
  readonly blockedWaitMs?: number;
};

export type RemoveNodeResult =
  | { readonly ok: true }
  | {
      readonly refuse:
        | "CLEAR_CHANNEL_OPEN"
        | "CLEAR_SETUP_IN_PROGRESS"
        | "CLEAR_SETUP_STOPPED_TRANSFER"
        | "CLEAR_SETUP_STOPPED_OPEN"
        | "NODE_IN_OTHER_TAB";
    };

// Fresh channels first; the key-store lock is held while deleting, so no tab restarts the node.
export async function removeNode(input: RemoveNodeInput): Promise<RemoveNodeResult> {
  // Money on its way to these keys, or a channel being funded that the node has not listed yet.
  // A stopped setup counts until the node has settled it against the chain and its channels.
  const setup = await input.loadSetup();
  if (isSetupInFlight(setup)) {
    if (setup?.isDiscarded !== true) return { refuse: "CLEAR_SETUP_IN_PROGRESS" };
    return {
      refuse:
        setup.step === "transfer" ? "CLEAR_SETUP_STOPPED_TRANSFER" : "CLEAR_SETUP_STOPPED_OPEN",
    };
  }
  const check = checkClearData({ channels: await input.listChannels(), hasBackup: true });
  if ("refuse" in check) return check;
  await input.stopNode();
  const lock = await input.lockStore();
  if ("refuse" in lock) return lock;
  try {
    await clearNodeData(input.factory, input.databasePrefix, input.blockedWaitMs);
    return { ok: true };
  } finally {
    lock.ok.release();
  }
}

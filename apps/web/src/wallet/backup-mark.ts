// Whether the current keys were backed up: a mark names the storage prefix they were saved with.
import type { StoredNode } from "@payasyouask/fiber";

export const BACKUP_MARK_VERSION = 1;

export type BackupMark = { readonly databasePrefix: string };
export type NodeOnRecord = Pick<StoredNode, "databasePrefix" | "knownChannels">;
export type BackupMarkRecord = BackupMark & { readonly version: typeof BACKUP_MARK_VERSION };

export function toBackupMarkRecord(mark: BackupMark): BackupMarkRecord {
  return { version: BACKUP_MARK_VERSION, databasePrefix: mark.databasePrefix };
}

// An unreadable mark counts as none: the app then asks for a backup again, never less often.
export function readBackupMark(value: unknown): BackupMark | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { version, databasePrefix } = value as Readonly<Record<string, unknown>>;
  if (version !== BACKUP_MARK_VERSION) return undefined;
  return typeof databasePrefix === "string" && databasePrefix !== ""
    ? { databasePrefix }
    : undefined;
}

export function hasBackupFor(
  mark: BackupMark | undefined,
  stored: NodeOnRecord | undefined,
): boolean {
  return mark !== undefined && stored?.databasePrefix === mark.databasePrefix;
}

// "Has a channel" stands in for "after the first redemption" until redemption is built.
export function shouldAskForBackup(
  stored: NodeOnRecord | undefined,
  mark: BackupMark | undefined,
): boolean {
  return stored !== undefined && stored.knownChannels.length > 0 && !hasBackupFor(mark, stored);
}

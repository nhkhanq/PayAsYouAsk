// Where each kind of synced item lives on this device: read into a snapshot, and written back with
// the time it was made, so an item synced in is not taken as a newer local change.
import type { SyncedStore } from "#src/features/chat/chat-history.ts";
import type { BuilderStore } from "#src/features/build/builder-store.ts";
import { readSavedProject } from "#src/features/build/builder-store.ts";
import type { WorkspaceStore } from "#src/features/workspaces/workspace-store.ts";
import { isPersonal, readWorkspace } from "#src/features/workspaces/workspace.ts";
import {
  emptyItems,
  type LocalChanges,
  type SyncItem,
  type SyncItems,
} from "#src/features/sync/snapshot.ts";

export type SyncSources = {
  readonly chats: SyncedStore | undefined;
  readonly documents: SyncedStore | undefined;
  readonly workspaces: WorkspaceStore;
  readonly projects: BuilderStore;
};

const BIGINT_TAG = "$bigint";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A value with its bigints as tagged strings, so it survives JSON. */
export function toPlain(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_, entry: unknown) =>
      typeof entry === "bigint" ? { [BIGINT_TAG]: entry.toString() } : entry,
    ),
  ) as unknown;
}

/** The value with its tagged strings turned back into bigints. */
export function fromPlain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(fromPlain);
  if (!isRecord(value)) return value;
  const tagged = value[BIGINT_TAG];
  if (
    Object.keys(value).length === 1 &&
    typeof tagged === "string" &&
    /^-?\d{1,40}$/.test(tagged)
  ) {
    return BigInt(tagged);
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fromPlain(entry)]));
}

export async function collectItems(sources: SyncSources): Promise<SyncItems> {
  await sources.workspaces.ready;
  const summaries = await sources.projects.list();
  const projects = await Promise.all(summaries.map((summary) => sources.projects.load(summary.id)));
  return {
    ...emptyItems(),
    chats: sources.chats?.exportItems() ?? [],
    documents: sources.documents?.exportItems() ?? [],
    workspaces: sources.workspaces
      .list()
      .filter((workspace) => !isPersonal(workspace))
      .map((workspace) => ({
        id: workspace.id,
        at: workspace.updatedAtMs,
        data: toPlain(workspace),
      })),
    projects: projects.flatMap((project): SyncItem[] =>
      project === undefined
        ? []
        : [{ id: project.id, at: project.updatedAtMs, data: toPlain(project) }],
    ),
  };
}

export async function applyChanges(sources: SyncSources, changes: LocalChanges): Promise<void> {
  const { chats, documents, workspaces, projects } = changes;
  if (chats.put.length > 0 || chats.remove.length > 0) {
    sources.chats?.importItems(
      chats.put.map((item) => item.data),
      chats.remove,
    );
  }
  if (documents.put.length > 0 || documents.remove.length > 0) {
    sources.documents?.importItems(
      documents.put.map((item) => item.data),
      documents.remove,
    );
  }
  for (const item of workspaces.put) {
    const workspace = readWorkspace(fromPlain(item.data));
    if (workspace?.id !== item.id) continue;
    try {
      await sources.workspaces.save(workspace);
    } catch {
      // This device holds as many workspaces as it can: the rest stay synced, not shown here.
    }
  }
  for (const id of workspaces.remove) await sources.workspaces.remove(id);
  for (const item of projects.put) {
    const project = readSavedProject(fromPlain(item.data));
    if (project?.id === item.id) await sources.projects.save(project);
  }
  for (const id of projects.remove) await sources.projects.remove(id);
}

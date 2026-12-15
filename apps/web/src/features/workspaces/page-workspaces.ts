// The page's workspaces, kept outside React like the chat session, so every screen and the
// payment path read the same open workspace.
import { useSyncExternalStore } from "react";
import {
  createIndexedDbWorkspaceBackend,
  createMemoryWorkspaceBackend,
  createWorkspaceStore,
  localOpenIdStorage,
  type WorkspaceStore,
} from "#src/features/workspaces/workspace-store.ts";
import { isPersonal, workspaceIdOf, type Workspace } from "#src/features/workspaces/workspace.ts";

let pageStore: WorkspaceStore | undefined;

export function getPageWorkspaces(): WorkspaceStore {
  pageStore ??= createWorkspaceStore(
    typeof indexedDB === "undefined"
      ? createMemoryWorkspaceBackend()
      : createIndexedDbWorkspaceBackend(indexedDB),
    localOpenIdStorage(() => window.localStorage),
  );
  return pageStore;
}

/** The open workspace's id to tag a new item with; undefined in Personal. */
export function openWorkspaceTag(): string | undefined {
  const opened = getPageWorkspaces().opened();
  return isPersonal(opened) ? undefined : opened.id;
}

export function useWorkspaces(store: WorkspaceStore = getPageWorkspaces()): {
  readonly list: readonly Workspace[];
  readonly opened: Workspace;
} {
  const list = useSyncExternalStore(store.subscribe, store.list, store.list);
  const opened = useSyncExternalStore(store.subscribe, store.opened, store.opened);
  return { list, opened };
}

/** Keeps the items of the open workspace: an item of a deleted workspace belongs to Personal. */
export function inWorkspace<T extends { readonly workspaceId?: string | undefined }>(
  items: readonly T[],
  opened: Workspace,
  known: readonly Workspace[],
): readonly T[] {
  return items.filter((item) => workspaceIdOf(item.workspaceId, known) === opened.id);
}

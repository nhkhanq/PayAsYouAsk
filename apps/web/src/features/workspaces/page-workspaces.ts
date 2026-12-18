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

/** An item of a deleted workspace belongs to Personal. */
export function inWorkspace<T extends { readonly workspaceId?: string | undefined }>(
  items: readonly T[],
  opened: Workspace,
  known: readonly Workspace[],
): readonly T[] {
  return items.filter((item) => workspaceIdOf(item.workspaceId, known) === opened.id);
}

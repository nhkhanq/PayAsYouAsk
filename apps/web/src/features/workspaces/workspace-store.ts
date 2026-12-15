// The workspaces made on this device, kept in IndexedDB, and which one is open. Personal is not
// stored: it always exists, so a damaged or blocked store still leaves the app usable.
import {
  PERSONAL,
  PERSONAL_ID,
  readWorkspace,
  type Workspace,
} from "#src/features/workspaces/workspace.ts";

export type WorkspaceStore = {
  /** Personal first, then the others, oldest first. Only Personal until the first read ends. */
  readonly list: () => readonly Workspace[];
  readonly opened: () => Workspace;
  readonly open: (id: string) => void;
  readonly save: (workspace: Workspace) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
  /** Resolves once the first read finished, read or not. */
  readonly ready: Promise<void>;
};

export type WorkspaceBackend = {
  readonly all: () => Promise<readonly unknown[]>;
  readonly put: (workspace: Workspace) => Promise<void>;
  readonly delete: (id: string) => Promise<void>;
};

export type OpenIdStorage = {
  readonly read: () => string | undefined;
  readonly write: (id: string) => void;
};

export const MAX_WORKSPACES = 20;

export function createWorkspaceStore(
  backend: WorkspaceBackend,
  openIdStorage: OpenIdStorage,
): WorkspaceStore {
  const listeners = new Set<() => void>();
  let workspaces: readonly Workspace[] = [PERSONAL];
  let openId = PERSONAL_ID;
  try {
    openId = openIdStorage.read() ?? PERSONAL_ID;
  } catch {
    // Converted to Personal: a blocked storage only forgets which workspace was open.
  }
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const opened = (): Workspace =>
    workspaces.find((workspace) => workspace.id === openId) ?? PERSONAL;
  const ready = backend
    .all()
    .then((values) => {
      const read = values.flatMap((value) => readWorkspace(value) ?? []);
      workspaces = [PERSONAL, ...read.sort((a, b) => a.createdAtMs - b.createdAtMs)];
      notify();
    })
    .catch(() => {
      // Converted to Personal alone: damaged or blocked storage, and the app still works.
    });
  return {
    list: () => workspaces,
    opened,
    open(id) {
      openId = workspaces.some((workspace) => workspace.id === id) ? id : PERSONAL_ID;
      try {
        openIdStorage.write(openId);
      } catch {
        // Not saved: the workspace stays open for this visit.
      }
      notify();
    },
    async save(workspace) {
      if (workspace.id === PERSONAL_ID) return;
      const isNew = !workspaces.some((listed) => listed.id === workspace.id);
      if (isNew && workspaces.length > MAX_WORKSPACES) throw new Error("WORKSPACES_FULL");
      await backend.put(workspace);
      workspaces = isNew
        ? [...workspaces, workspace]
        : workspaces.map((listed) => (listed.id === workspace.id ? workspace : listed));
      notify();
    },
    async remove(id) {
      if (id === PERSONAL_ID) return;
      await backend.delete(id);
      workspaces = workspaces.filter((listed) => listed.id !== id);
      if (openId === id) openId = PERSONAL_ID;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    ready,
  };
}

export function createMemoryWorkspaceBackend(initial: readonly unknown[] = []): WorkspaceBackend {
  const kept = new Map<string, unknown>();
  initial.forEach((value, index) => {
    const id =
      typeof value === "object" && value !== null && "id" in value
        ? value.id
        : `entry-${String(index)}`;
    kept.set(String(id), value);
  });
  return {
    all: () => Promise.resolve([...kept.values()]),
    put(workspace) {
      kept.set(workspace.id, workspace);
      return Promise.resolve();
    },
    delete(id) {
      kept.delete(id);
      return Promise.resolve();
    },
  };
}

const DB_NAME = "payasyouask-workspaces";
const STORE = "workspaces";

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB request failed"));
    };
  });
}

/** Workspaces in IndexedDB; a daily budget is a BigInt, which IndexedDB clones as it is. */
export function createIndexedDbWorkspaceBackend(factory: IDBFactory): WorkspaceBackend {
  let opened: Promise<IDBDatabase> | undefined;
  const database = (): Promise<IDBDatabase> => {
    opened ??= (() => {
      const request = factory.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: "id" });
      };
      return settled(request);
    })();
    return opened;
  };
  const objects = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
    (await database()).transaction(STORE, mode).objectStore(STORE);
  return {
    all: async () => settled((await objects("readonly")).getAll()),
    async put(workspace) {
      await settled((await objects("readwrite")).put(workspace));
    },
    async delete(id) {
      await settled((await objects("readwrite")).delete(id));
    },
  };
}

const OPEN_KEY = "payasyouask.workspace.open";

export function localOpenIdStorage(storage: () => Storage): OpenIdStorage {
  return {
    read: () => storage().getItem(OPEN_KEY) ?? undefined,
    write(id) {
      storage().setItem(OPEN_KEY, id);
    },
  };
}

// The apps built on this device, kept in IndexedDB: a project holds whole files and versions, far
// more than the chat history in localStorage should carry.
import type { BuildState, BuildStepKind } from "#src/features/build/build-agent.ts";
import type { ProjectFiles } from "#src/features/build/project.ts";

export type BuildVersion = {
  /** What made it: a step of the agent, or the user going back to an earlier version. */
  readonly kind: BuildStepKind | "restore";
  /** The step's title: a file, a change asked for, or the version gone back to. */
  readonly label: string;
  readonly atMs: number;
  readonly files: ProjectFiles;
};

export type SavedProject = {
  readonly id: string;
  readonly title: string;
  readonly updatedAtMs: number;
  readonly state: BuildState;
  /** Oldest first. */
  readonly versions: readonly BuildVersion[];
  readonly share?: { readonly url: string; readonly expiresAtMs: number };
  /** The workspace the app was made in; absent in Personal. */
  readonly workspaceId?: string;
};

export type ProjectSummary = {
  readonly id: string;
  readonly title: string;
  readonly updatedAtMs: number;
  readonly fileCount: number;
  readonly workspaceId?: string;
};

export type BuilderStore = {
  readonly list: () => Promise<readonly ProjectSummary[]>;
  readonly load: (id: string) => Promise<SavedProject | undefined>;
  readonly save: (project: SavedProject) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
};

export const MAX_SAVED_PROJECTS = 20;
export const MAX_SAVED_VERSIONS = 10;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isFiles = (value: unknown): value is ProjectFiles =>
  isRecord(value) && Object.values(value).every((content) => typeof content === "string");

/** A project read back from storage, or undefined when it is not one this app saved. */
export function readSavedProject(value: unknown): SavedProject | undefined {
  if (!isRecord(value)) return undefined;
  const { id, title, updatedAtMs, state, versions } = value;
  if (typeof id !== "string" || typeof title !== "string" || typeof updatedAtMs !== "number") {
    return undefined;
  }
  if (!isRecord(state) || !isFiles(state.files) || !Array.isArray(state.steps)) return undefined;
  if (typeof state.request !== "string" || typeof state.spentShannons !== "bigint") {
    return undefined;
  }
  if (
    !Array.isArray(versions) ||
    !versions.every((version) => isRecord(version) && isFiles(version.files))
  ) {
    return undefined;
  }
  return value as SavedProject;
}

const sameFiles = (a: ProjectFiles, b: ProjectFiles): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/** The project with these files as its newest version, unless they are the newest already. */
export function withVersion(
  project: SavedProject,
  made: { readonly kind: BuildVersion["kind"]; readonly label: string },
  files: ProjectFiles,
  atMs: number,
): SavedProject {
  const last = project.versions.at(-1);
  if (Object.keys(files).length === 0 || (last !== undefined && sameFiles(last.files, files))) {
    return project;
  }
  return {
    ...project,
    versions: [...project.versions, { ...made, atMs, files }].slice(-MAX_SAVED_VERSIONS),
  };
}

const summaryOf = (project: SavedProject): ProjectSummary => ({
  id: project.id,
  title: project.title,
  updatedAtMs: project.updatedAtMs,
  fileCount: Object.keys(project.state.files).length,
  ...(project.workspaceId === undefined ? {} : { workspaceId: project.workspaceId }),
});

const newestFirst = (a: { updatedAtMs: number }, b: { updatedAtMs: number }): number =>
  b.updatedAtMs - a.updatedAtMs;

export function createMemoryBuilderStore(): BuilderStore {
  const projects = new Map<string, SavedProject>();
  return {
    list: () => Promise.resolve([...projects.values()].sort(newestFirst).map(summaryOf)),
    load: (id) => Promise.resolve(projects.get(id)),
    save(project) {
      projects.set(project.id, project);
      const oldest = [...projects.values()].sort(newestFirst).slice(MAX_SAVED_PROJECTS);
      for (const old of oldest) projects.delete(old.id);
      return Promise.resolve();
    },
    remove(id) {
      projects.delete(id);
      return Promise.resolve();
    },
  };
}

const DATABASE_NAME = "payasyouask-builder";
const DATABASE_VERSION = 1;
const STORE_NAME = "projects";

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

/** Projects in IndexedDB; BigInt amounts are kept as they are, since IndexedDB clones them. */
export function createIndexedDbBuilderStore(factory: IDBFactory): BuilderStore {
  let opened: Promise<IDBDatabase> | undefined;
  const database = (): Promise<IDBDatabase> => {
    opened ??= (() => {
      const request = factory.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      };
      return settled(request);
    })();
    return opened;
  };
  const objects = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
    (await database()).transaction(STORE_NAME, mode).objectStore(STORE_NAME);
  const all = async (): Promise<SavedProject[]> => {
    const read: unknown[] = await settled((await objects("readonly")).getAll());
    return read.flatMap((value) => {
      const project = readSavedProject(value);
      return project === undefined ? [] : [project];
    });
  };
  return {
    list: async () => (await all()).sort(newestFirst).map(summaryOf),
    load: async (id) => readSavedProject(await settled((await objects("readonly")).get(id))),
    async save(project) {
      await settled((await objects("readwrite")).put(project));
      const oldest = (await all()).sort(newestFirst).slice(MAX_SAVED_PROJECTS);
      for (const old of oldest) await settled((await objects("readwrite")).delete(old.id));
    },
    async remove(id) {
      await settled((await objects("readwrite")).delete(id));
    },
  };
}

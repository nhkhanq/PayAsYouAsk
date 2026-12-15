// The documents the agent finished, kept in this browser so a new run or a reload never loses one:
// each can be opened again and downloaded as Word or PDF.
import type { SyncedStore } from "#src/features/chat/chat-history.ts";

export type SavedDocument = {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly markdown: string;
  readonly createdAtMs: number;
  /** What the run paid, every step together. */
  readonly spentShannons: bigint;
  /** The workspace the run was made in; absent in Personal. */
  readonly workspaceId?: string;
};

export type DocumentStore = {
  /** Newest first. */
  readonly list: () => readonly SavedDocument[];
  readonly save: (document: Omit<SavedDocument, "createdAtMs">) => void;
  readonly remove: (id: string) => void;
  /** The document shown on the Agent screen, if one is open. */
  readonly opened: () => SavedDocument | undefined;
  readonly open: (id: string) => void;
  readonly close: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  /** For sync: every document as stored, and documents written back with their own times. */
  readonly sync?: SyncedStore;
};

export const MAX_SAVED_DOCUMENTS = 30;
const DOCUMENTS_KEY = "payasyouask.agentDocuments.v1";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readDocument(value: unknown): SavedDocument | undefined {
  if (!isRecord(value)) return undefined;
  const { id, title, goal, markdown, createdAtMs, spentShannons } = value;
  if (
    typeof id !== "string" ||
    typeof title !== "string" ||
    typeof goal !== "string" ||
    typeof markdown !== "string" ||
    typeof createdAtMs !== "number" ||
    typeof spentShannons !== "string" ||
    !/^\d{1,30}$/.test(spentShannons)
  ) {
    return undefined;
  }
  const { workspaceId } = value;
  return {
    id,
    title,
    goal,
    markdown,
    createdAtMs,
    spentShannons: BigInt(spentShannons),
    ...(typeof workspaceId === "string" ? { workspaceId } : {}),
  };
}

function readDocuments(text: string | null): SavedDocument[] {
  if (text === null) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((value) => readDocument(value) ?? []);
  } catch {
    // Converted to an empty list: a damaged entry must not stop the Agent screen.
    return [];
  }
}

const toStored = (saved: SavedDocument): Record<string, unknown> => ({
  ...saved,
  spentShannons: saved.spentShannons.toString(),
});

export function createDocumentStore(storage: () => Storage, nowMs: () => number): DocumentStore {
  const listeners = new Set<() => void>();
  let documents: readonly SavedDocument[] | undefined;
  let openedId: string | undefined;
  const notify = (): void => {
    for (const listener of listeners) listener();
  };

  const read = (): readonly SavedDocument[] => {
    if (documents !== undefined) return documents;
    try {
      documents = readDocuments(storage().getItem(DOCUMENTS_KEY));
    } catch {
      // Converted to an empty list: storage can be blocked, and the agent still works.
      documents = [];
    }
    return documents;
  };

  // The oldest are dropped until the list fits the browser's storage.
  const write = (next: readonly SavedDocument[]): void => {
    documents = next;
    let kept = next;
    for (;;) {
      try {
        storage().setItem(DOCUMENTS_KEY, JSON.stringify(kept.map(toStored)));
        break;
      } catch {
        if (kept.length <= 1) break;
        kept = kept.slice(0, -1);
      }
    }
    notify();
  };

  return {
    list: read,
    save(document) {
      const saved: SavedDocument = { ...document, createdAtMs: nowMs() };
      write(
        [saved, ...read().filter((listed) => listed.id !== document.id)].slice(
          0,
          MAX_SAVED_DOCUMENTS,
        ),
      );
    },
    remove(id) {
      if (openedId === id) openedId = undefined;
      write(read().filter((listed) => listed.id !== id));
    },
    opened: () => read().find((listed) => listed.id === openedId),
    open(id) {
      openedId = id;
      notify();
    },
    close() {
      openedId = undefined;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync: {
      exportItems: () =>
        read().map((saved) => ({ id: saved.id, at: saved.createdAtMs, data: toStored(saved) })),
      importItems(put, remove) {
        const incoming = put.flatMap((value) => readDocument(value) ?? []);
        const gone = new Set([...remove, ...incoming.map((saved) => saved.id)]);
        if (openedId !== undefined && remove.includes(openedId)) openedId = undefined;
        const next = [...incoming, ...read().filter((saved) => !gone.has(saved.id))].sort(
          (a, b) => b.createdAtMs - a.createdAtMs,
        );
        write(next.slice(0, MAX_SAVED_DOCUMENTS));
      },
    },
  };
}

let pageDocuments: DocumentStore | undefined;

export function getPageDocumentStore(): DocumentStore {
  pageDocuments ??= createDocumentStore(() => window.localStorage, Date.now);
  return pageDocuments;
}

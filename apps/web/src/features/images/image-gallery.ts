// The pictures delivered on this device, kept in IndexedDB so a reload or a new session never loses
// one that was paid for. IndexedDB, not localStorage: a picture is a blob of a megabyte or so.
import type { Receipt } from "#src/shared/payments/payment.ts";

export type SavedImage = {
  readonly id: string;
  readonly model: string;
  readonly prompt: string;
  readonly createdAtMs: number;
  readonly blob: Blob;
  /** The picture's MIME type, which names the file it is saved as. */
  readonly imageType: string;
  readonly receipt?: Receipt;
  /** The workspace it was made in; absent in Personal. */
  readonly workspaceId?: string;
};

export type ImageGallery = {
  /** Newest first; empty until the first read finishes. */
  readonly list: () => readonly SavedImage[];
  readonly save: (image: SavedImage) => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
};

export const MAX_SAVED_IMAGES = 40;
const DB_NAME = "payasyouask-images";
const STORE = "images";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** A saved picture read back, or undefined when the entry is not one this app wrote. */
export function readSavedImage(value: unknown): SavedImage | undefined {
  if (!isRecord(value)) return undefined;
  const { id, model, prompt, createdAtMs, blob, imageType } = value;
  if (
    typeof id !== "string" ||
    typeof model !== "string" ||
    typeof prompt !== "string" ||
    typeof createdAtMs !== "number" ||
    !(blob instanceof Blob) ||
    typeof imageType !== "string"
  ) {
    return undefined;
  }
  return value as SavedImage;
}

type Backend = {
  readonly all: () => Promise<readonly unknown[]>;
  readonly put: (image: SavedImage) => Promise<void>;
  readonly delete: (id: string) => Promise<void>;
};

function createGallery(backend: Backend): ImageGallery {
  const listeners = new Set<() => void>();
  let images: readonly SavedImage[] = [];
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  const reload = async (): Promise<void> => {
    const read = (await backend.all()).flatMap((value) => readSavedImage(value) ?? []);
    images = [...read].sort((a, b) => b.createdAtMs - a.createdAtMs);
    notify();
  };
  // Read once at start; a damaged or blocked store leaves the gallery empty, and images still work.
  void reload().catch(() => undefined);
  return {
    list: () => images,
    async save(image) {
      await backend.put(image);
      // The oldest beyond the limit are dropped, so the store never grows without end.
      const kept = [image, ...images.filter((listed) => listed.id !== image.id)];
      for (const old of kept.slice(MAX_SAVED_IMAGES)) await backend.delete(old.id);
      images = kept.slice(0, MAX_SAVED_IMAGES);
      notify();
    },
    async remove(id) {
      await backend.delete(id);
      images = images.filter((listed) => listed.id !== id);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function createMemoryImageGallery(initial: readonly SavedImage[] = []): ImageGallery {
  const kept = new Map(initial.map((image) => [image.id, image]));
  return createGallery({
    all: () => Promise.resolve([...kept.values()]),
    put: (image) => {
      kept.set(image.id, image);
      return Promise.resolve();
    },
    delete: (id) => {
      kept.delete(id);
      return Promise.resolve();
    },
  });
}

function request<T>(run: () => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const pending = run();
    pending.onsuccess = () => {
      resolve(pending.result);
    };
    pending.onerror = () => {
      reject(pending.error ?? new Error("IndexedDB request failed"));
    };
  });
}

export function createIndexedDbImageGallery(factory: IDBFactory): ImageGallery {
  let opened: Promise<IDBDatabase> | undefined;
  const database = (): Promise<IDBDatabase> => {
    opened ??= new Promise((resolve, reject) => {
      const open = factory.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore(STORE, { keyPath: "id" });
      };
      open.onsuccess = () => {
        resolve(open.result);
      };
      open.onerror = () => {
        reject(open.error ?? new Error("IndexedDB could not open"));
      };
    });
    return opened;
  };
  const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> =>
    (await database()).transaction(STORE, mode).objectStore(STORE);
  return createGallery({
    all: async () => {
      const images = await store("readonly");
      return request(() => images.getAll());
    },
    put: async (image) => {
      const images = await store("readwrite");
      await request(() => images.put(image));
    },
    delete: async (id) => {
      const images = await store("readwrite");
      await request(() => images.delete(id));
    },
  });
}

let pageGallery: ImageGallery | undefined;

export function getPageImageGallery(): ImageGallery {
  pageGallery ??=
    typeof indexedDB === "undefined"
      ? createMemoryImageGallery()
      : createIndexedDbImageGallery(indexedDB);
  return pageGallery;
}

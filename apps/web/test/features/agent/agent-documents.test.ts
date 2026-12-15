import { describe, expect, it } from "vitest";
import { createDocumentStore, MAX_SAVED_DOCUMENTS } from "#src/features/agent/agent-documents.ts";

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

const DOCUMENT = {
  title: "Learning Spanish",
  goal: "A guide to learning Spanish",
  markdown: "Intro\n\n## Costs\nSome text",
  spentShannons: 12n,
};

describe("document store", () => {
  it("keeps a finished document across a reload, the newest first", () => {
    const storage = memoryStorage();
    let now = 10;
    const store = createDocumentStore(
      () => storage,
      () => now,
    );
    store.save({ ...DOCUMENT, id: "a" });
    now = 20;
    store.save({ ...DOCUMENT, id: "b", title: "Second" });
    const reloaded = createDocumentStore(
      () => storage,
      () => now,
    );
    expect(reloaded.list().map((saved) => [saved.id, saved.title])).toEqual([
      ["b", "Second"],
      ["a", "Learning Spanish"],
    ]);
    expect(reloaded.list()[1]).toMatchObject({ ...DOCUMENT, id: "a", createdAtMs: 10 });
  });

  it("opens one document at a time, and forgets it when it is deleted", () => {
    const store = createDocumentStore(memoryStorage, () => 1);
    store.save({ ...DOCUMENT, id: "a" });
    store.open("a");
    expect(store.opened()?.id).toBe("a");
    store.remove("a");
    expect(store.opened()).toBeUndefined();
    expect(store.list()).toEqual([]);
  });

  it("keeps the newest documents only, and reads damaged storage as empty", () => {
    const storage = memoryStorage();
    const store = createDocumentStore(
      () => storage,
      () => 1,
    );
    for (let index = 0; index <= MAX_SAVED_DOCUMENTS; index += 1) {
      store.save({ ...DOCUMENT, id: String(index) });
    }
    expect(store.list()).toHaveLength(MAX_SAVED_DOCUMENTS);
    storage.setItem("payasyouask.agentDocuments.v1", "{not json");
    expect(
      createDocumentStore(
        () => storage,
        () => 1,
      ).list(),
    ).toEqual([]);
  });
});

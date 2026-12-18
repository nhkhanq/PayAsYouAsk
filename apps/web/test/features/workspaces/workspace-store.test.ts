import { describe, expect, it } from "vitest";
import {
  createMemoryWorkspaceBackend,
  createWorkspaceStore,
  type OpenIdStorage,
  type WorkspaceBackend,
} from "#src/features/workspaces/workspace-store.ts";
import { PERSONAL_ID, type Workspace } from "#src/features/workspaces/workspace.ts";

const workspace = (id: string, createdAtMs: number): Workspace => ({
  id,
  name: id,
  icon: "",
  domain: "",
  instructions: "",
  notes: "",
  agents: [],
  starters: [],
  createdAtMs,
  updatedAtMs: createdAtMs,
});

function memoryOpenId(initial?: string): OpenIdStorage & { value: string | undefined } {
  const kept = {
    value: initial,
    read: () => kept.value,
    write: (id: string) => {
      kept.value = id;
    },
  };
  return kept;
}

describe("workspace store", () => {
  it("lists Personal first, then the saved workspaces oldest first", async () => {
    const store = createWorkspaceStore(
      createMemoryWorkspaceBackend([workspace("b", 2), workspace("a", 1)]),
      memoryOpenId(),
    );
    await store.ready;
    expect(store.list().map((listed) => listed.id)).toEqual([PERSONAL_ID, "a", "b"]);
    expect(store.opened().id).toBe(PERSONAL_ID);
  });

  it("creates, edits, opens and deletes a workspace", async () => {
    const openId = memoryOpenId();
    const store = createWorkspaceStore(createMemoryWorkspaceBackend(), openId);
    await store.ready;
    await store.save(workspace("a", 1));
    store.open("a");
    expect(store.opened().id).toBe("a");
    expect(openId.value).toBe("a");
    await store.save({ ...workspace("a", 1), name: "Renamed" });
    expect(store.opened().name).toBe("Renamed");
    await store.remove("a");
    expect(store.list().map((listed) => listed.id)).toEqual([PERSONAL_ID]);
    expect(store.opened().id).toBe(PERSONAL_ID);
  });

  it("skips damaged entries", async () => {
    const store = createWorkspaceStore(
      createMemoryWorkspaceBackend([workspace("a", 1), { id: "broken", name: 3 }]),
      memoryOpenId(),
    );
    await store.ready;
    expect(store.list().map((listed) => listed.id)).toEqual([PERSONAL_ID, "a"]);
  });

  it("falls back to Personal when the store is blocked or the open one is gone", async () => {
    const blocked: WorkspaceBackend = {
      all: () => Promise.reject(new Error("blocked")),
      put: () => Promise.reject(new Error("blocked")),
      delete: () => Promise.reject(new Error("blocked")),
    };
    const store = createWorkspaceStore(blocked, memoryOpenId("gone"));
    await store.ready;
    expect(store.list().map((listed) => listed.id)).toEqual([PERSONAL_ID]);
    expect(store.opened().id).toBe(PERSONAL_ID);
    await expect(store.save(workspace("a", 1))).rejects.toThrow();
  });

  it("never stores or deletes Personal", async () => {
    const backend = createMemoryWorkspaceBackend();
    const store = createWorkspaceStore(backend, memoryOpenId());
    await store.save({ ...workspace(PERSONAL_ID, 1), name: "Hijacked" });
    await store.remove(PERSONAL_ID);
    expect(await backend.all()).toEqual([]);
    expect(store.list().map((listed) => listed.id)).toEqual([PERSONAL_ID]);
  });
});

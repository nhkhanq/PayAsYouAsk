import { syncKeysOf } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { createMemoryBuilderStore } from "#src/features/app-builder/builder-store.ts";
import type { SyncedStore } from "#src/features/chat/chat-history.ts";
import type { SyncedIds } from "#src/features/sync/snapshot.ts";
import { createSyncEngine, type SyncPorts } from "#src/features/sync/sync-engine.ts";
import { fromPlain, toPlain } from "#src/features/sync/sync-sources.ts";
import {
  createMemoryWorkspaceBackend,
  createWorkspaceStore,
} from "#src/features/workspaces/workspace-store.ts";
import type { Workspace } from "#src/features/workspaces/workspace.ts";

const NODE_KEY = new Uint8Array(32).fill(7);

type Chat = { readonly id: string; readonly at: number; readonly text: string };

function memoryChats(initial: readonly Chat[] = []): SyncedStore & { chats: Map<string, Chat> } {
  const chats = new Map(initial.map((chat) => [chat.id, chat]));
  return {
    chats,
    exportItems: () =>
      [...chats.values()].map((chat) => ({ id: chat.id, at: chat.at, data: chat })),
    importItems(put, remove) {
      for (const id of remove) chats.delete(id);
      for (const value of put) {
        const chat = value as Chat;
        chats.set(chat.id, chat);
      }
    },
  };
}

type Service = {
  version: number;
  body: Uint8Array | undefined;
  puts: number;
  /** Writes made by another device just before this device's next write lands. */
  beforePut: (() => void) | undefined;
  readonly fetch: SyncPorts["fetch"];
};

function fakeService(token: string): Service {
  const service: Service = {
    version: 0,
    body: undefined,
    puts: 0,
    beforePut: undefined,
    fetch: async (_input, init) => {
      await Promise.resolve();
      const headers = new Headers(init.headers);
      if (headers.get("authorization") !== `Sync ${token}`)
        return new Response(null, { status: 401 });
      if (init.method === "GET") {
        return service.body === undefined
          ? new Response(null, { status: 204, headers: { "x-sync-version": "0" } })
          : new Response(service.body.slice(), {
              status: 200,
              headers: { "x-sync-version": String(service.version) },
            });
      }
      const hook = service.beforePut;
      service.beforePut = undefined;
      hook?.();
      if (Number(headers.get("x-sync-base-version")) !== service.version) {
        return Response.json({ error: "SYNC_VERSION_CONFLICT" }, { status: 409 });
      }
      service.body = new Uint8Array(await new Response(init.body).arrayBuffer());
      service.version += 1;
      service.puts += 1;
      return Response.json({ version: service.version });
    },
  };
  return service;
}

const workspace = (id: string, atMs: number): Workspace => ({
  id,
  name: id,
  icon: "",
  domain: "",
  instructions: "",
  notes: "",
  agents: [],
  starters: [],
  dailyBudgetShannons: 5_000_000_000n,
  createdAtMs: atMs,
  updatedAtMs: atMs,
});

function device(service: Service, chats: readonly Chat[] = [], nodeKey = NODE_KEY) {
  const history = memoryChats(chats);
  const workspaces = createWorkspaceStore(createMemoryWorkspaceBackend(), {
    read: () => undefined,
    write: () => undefined,
  });
  const projects = createMemoryBuilderStore();
  let synced: SyncedIds | undefined;
  let nonce = 0;
  const engine = createSyncEngine({
    keys: () => Promise.resolve(syncKeysOf(nodeKey)),
    fetch: service.fetch,
    baseUrl: "/api",
    sources: { chats: history, documents: undefined, workspaces, projects },
    syncedIds: {
      load: () => synced,
      save: (_, ids) => {
        synced = ids;
      },
    },
    nowMs: () => 1_800_000_000_000,
    randomBytes: (size) => new Uint8Array(size).fill((nonce += 1)),
    compress: (bytes) => Promise.resolve(bytes),
    decompress: (bytes) => Promise.resolve(bytes),
  });
  return { engine, history, workspaces };
}

const TOKEN = syncKeysOf(NODE_KEY).token;

describe("sync engine", () => {
  it("carries chats and workspaces to another device restored from the same keys", async () => {
    const service = fakeService(TOKEN);
    const phone = device(service, [{ id: "a", at: 1, text: "from the phone" }]);
    await phone.workspaces.save(workspace("w1", 5));
    expect(await phone.engine.syncNow()).toEqual({
      state: "synced",
      atMs: 1_800_000_000_000,
      isCut: false,
    });
    expect(service.body).toBeDefined();
    expect(new TextDecoder().decode(service.body)).not.toContain("from the phone");

    const laptop = device(service, [{ id: "b", at: 2, text: "from the laptop" }]);
    await laptop.engine.syncNow();
    expect([...laptop.history.chats.keys()].sort()).toEqual(["a", "b"]);
    expect(laptop.workspaces.list().map((listed) => listed.id)).toContain("w1");
    expect(laptop.workspaces.list().find((listed) => listed.id === "w1")?.dailyBudgetShannons).toBe(
      5_000_000_000n,
    );

    await phone.engine.syncNow();
    expect([...phone.history.chats.keys()].sort()).toEqual(["a", "b"]);
  });

  it("sends nothing when nothing changed", async () => {
    const service = fakeService(TOKEN);
    const phone = device(service, [{ id: "a", at: 1, text: "x" }]);
    await phone.engine.syncNow();
    await phone.engine.syncNow();
    expect(service.puts).toBe(1);
  });

  it("deletes on every device a chat deleted on one", async () => {
    const service = fakeService(TOKEN);
    const phone = device(service, [{ id: "a", at: 1, text: "x" }]);
    await phone.engine.syncNow();
    const laptop = device(service);
    await laptop.engine.syncNow();
    expect(laptop.history.chats.has("a")).toBe(true);

    laptop.history.chats.delete("a");
    await laptop.engine.syncNow();
    await phone.engine.syncNow();
    expect(phone.history.chats.has("a")).toBe(false);
  });

  it("reads again and merges when another device wrote in between", async () => {
    const service = fakeService(TOKEN);
    const laptop = device(service, [{ id: "b", at: 2, text: "y" }]);
    await laptop.engine.syncNow();
    const laptopWrite = service.body;
    service.body = undefined;
    service.version = 0;
    const phone = device(service, [{ id: "a", at: 1, text: "x" }]);
    service.beforePut = () => {
      service.body = laptopWrite;
      service.version = 1;
    };
    expect(await phone.engine.syncNow()).toMatchObject({ state: "synced" });
    expect(service.version).toBe(2);
    expect([...phone.history.chats.keys()].sort()).toEqual(["a", "b"]);
    await laptop.engine.syncNow();
    expect([...laptop.history.chats.keys()].sort()).toEqual(["a", "b"]);
  });

  it("refuses a copy sealed with other keys and changes nothing here", async () => {
    const service = fakeService(TOKEN);
    await device(service, [{ id: "a", at: 1, text: "x" }]).engine.syncNow();
    const other = device(fakeServiceSharing(service), [], new Uint8Array(32).fill(9));
    expect(await other.engine.syncNow()).toEqual({ state: "error", code: "SYNC_UNREADABLE" });
    expect(other.history.chats.size).toBe(0);
  });

  it("says the service cannot be reached, without failing anything here", async () => {
    const offline = device({
      ...fakeService(TOKEN),
      fetch: () => Promise.reject(new TypeError("offline")),
    });
    expect(await offline.engine.syncNow()).toEqual({ state: "error", code: "SYNC_UNREACHABLE" });
  });
});

// The same stored copy served to any token, as if another wallet's token collided with this one.
function fakeServiceSharing(service: Service): Service {
  return {
    ...service,
    fetch: () =>
      Promise.resolve(
        new Response(service.body?.slice() ?? null, {
          status: 200,
          headers: { "x-sync-version": String(service.version) },
        }),
      ),
  };
}

describe("toPlain and fromPlain", () => {
  it("keep bigints through JSON and leave look-alike strings alone", () => {
    const value = { budget: 12n, list: [1n, "2"], nested: { $bigint: "3", other: 1 } };
    const back = fromPlain(JSON.parse(JSON.stringify(toPlain(value))));
    expect(back).toEqual({ budget: 12n, list: [1n, "2"], nested: { $bigint: "3", other: 1 } });
  });
});

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncKeysOf } from "@payasyouask/core";
import { afterEach, describe, expect, it } from "vitest";
import type { InvoiceNode } from "#src/payments/invoice-node.ts";
import { createF402Gate } from "#src/payments/f402-gate.ts";
import { createLogger } from "#src/logging/logger.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import { PLACEHOLDER_QUOTE_TABLE } from "#src/pricing/quote.ts";
import { createServiceServer } from "#src/http/server.ts";
import {
  createMemorySyncFiles,
  createSyncFiles,
  createSyncStore,
  type SyncLimits,
} from "#src/storage/sync-store.ts";
import { createMemoryUsedTokenStore } from "#src/payments/used-tokens.ts";

const UNUSED_NODE: InvoiceNode = {
  createInvoice: () => Promise.reject(new Error("no invoices here")),
  readInvoiceStatus: () => Promise.reject(new Error("no invoices here")),
};

const ID = "a".repeat(64);
const BYTES = new Uint8Array([1, 2, 3]);
const LIMITS: SyncLimits = {
  maxBytes: 64,
  maxRecords: 2,
  writesPerHour: 3,
  newRecordsPerClientPerDay: 100,
};

describe("sync store", () => {
  it("keeps one version per record and refuses a write on a stale version", () => {
    const store = createSyncStore({ files: createMemorySyncFiles(), limits: LIMITS });
    expect(store.get(ID)).toBeUndefined();
    expect(store.put(ID, 0, BYTES, 0)).toEqual({ ok: { version: 1 } });
    expect(store.put(ID, 0, BYTES, 1)).toEqual({ refuse: "SYNC_VERSION_CONFLICT", version: 1 });
    expect(store.put(ID, 1, new Uint8Array([9]), 2)).toEqual({ ok: { version: 2 } });
    expect(store.get(ID)).toEqual({ version: 2, bytes: new Uint8Array([9]) });
  });

  it("limits the new records of one client per day, never its writes to records it has", () => {
    const limits = { ...LIMITS, maxRecords: 100, newRecordsPerClientPerDay: 1 };
    const store = createSyncStore({ files: createMemorySyncFiles(), limits });
    const other = "b".repeat(64);
    expect(store.put(ID, 0, BYTES, 0, "client-a")).toHaveProperty("ok");
    expect(store.put(other, 0, BYTES, 1, "client-a")).toEqual({ refuse: "SYNC_RATE_LIMITED" });
    expect(store.put(ID, 1, BYTES, 2, "client-a")).toHaveProperty("ok");
    expect(store.put(other, 0, BYTES, 3, "client-b")).toHaveProperty("ok");
    expect(store.put("c".repeat(64), 0, BYTES, 86_400_000, "client-a")).toHaveProperty("ok");
  });

  it("limits writes per record per hour and the number of records", () => {
    const store = createSyncStore({ files: createMemorySyncFiles(), limits: LIMITS });
    for (let version = 0; version < 3; version += 1) store.put(ID, version, BYTES, version);
    expect(store.put(ID, 3, BYTES, 10)).toEqual({ refuse: "SYNC_RATE_LIMITED" });
    expect(store.put(ID, 3, BYTES, 3_600_010)).toEqual({ ok: { version: 4 } });
    expect(store.put("b".repeat(64), 0, BYTES, 0)).toEqual({ ok: { version: 1 } });
    expect(store.put("c".repeat(64), 0, BYTES, 0)).toEqual({ refuse: "SYNC_FULL" });
  });

  it("writes each record to its own file and reads it back after a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "sync-"));
    try {
      createSyncStore({ files: createSyncFiles(dir) }).put(ID, 0, BYTES, 0);
      expect(readdirSync(dir)).toEqual([`${ID}.sync`]);
      expect(createSyncStore({ files: createSyncFiles(dir) }).get(ID)).toEqual({
        version: 1,
        bytes: BYTES,
      });
      expect(createSyncFiles(dir).read("../etc")).toBeUndefined();
      expect([...readFileSync(join(dir, `${ID}.sync`)).subarray(4)]).toEqual([1, 2, 3]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

async function startSync() {
  const lines: string[] = [];
  const book = createQuoteBook({
    prices: PLACEHOLDER_QUOTE_TABLE,
    rate: () => ({ ckbRateMicroUsdCentsPerCkb: 1_000_000n, observedAtMs: Date.now() - 1_000 }),
    feeRatePpm: 0n,
    now: Date.now,
    maxRateAgeMs: 120_000,
    validitySec: 60,
    isSimulated: false,
  });
  const gate = createF402Gate({
    f402RootKey: new Uint8Array(32).fill(1),
    node: UNUSED_NODE,
    usedTokens: createMemoryUsedTokenStore(),
    quotes: book,
    now: Date.now,
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
  });
  const server = createServiceServer({
    logger: createLogger({ secrets: [], write: (line) => lines.push(line) }),
    probeNode: () => Promise.resolve("reachable"),
    gate,
    serveUse: () => Promise.reject(new Error("no chat here")),
    sync: {
      store: createSyncStore({ files: createMemorySyncFiles(), limits: LIMITS }),
      maxBytes: LIMITS.maxBytes,
    },
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1/sync`;
  return { base, lines };
}

describe("sync routes", () => {
  const { token } = syncKeysOf(new Uint8Array(32).fill(5));
  const auth = { authorization: `Sync ${token}` };

  it("stores sealed bytes and gives them back with their version", async () => {
    const { base, lines } = await startSync();
    const empty = await fetch(base, { headers: auth });
    expect(empty.status).toBe(204);
    expect(empty.headers.get("x-sync-version")).toBe("0");

    const put = await fetch(base, {
      method: "PUT",
      headers: { ...auth, "x-sync-base-version": "0" },
      body: BYTES,
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ version: 1 });

    const got = await fetch(base, { headers: auth });
    expect(got.status).toBe(200);
    expect(got.headers.get("x-sync-version")).toBe("1");
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(BYTES);
    expect(lines.join("\n")).not.toContain(token);
  });

  it("refuses a missing or malformed token, a stale version, a bad version and a large body", async () => {
    const { base } = await startSync();
    expect((await fetch(base)).status).toBe(401);
    expect((await fetch(base, { headers: { authorization: "Sync short" } })).status).toBe(401);
    const put = (version: string, body: Uint8Array) =>
      fetch(base, { method: "PUT", headers: { ...auth, "x-sync-base-version": version }, body });
    expect((await put("0", BYTES)).status).toBe(200);
    const stale = await put("0", BYTES);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "SYNC_VERSION_CONFLICT", version: 1 });
    expect((await put("x", BYTES)).status).toBe(400);
    expect((await put("1", new Uint8Array(65))).status).toBe(413);
    expect((await put("1", new Uint8Array())).status).toBe(400);
  });

  it("limits writes per hour", async () => {
    const { base } = await startSync();
    for (let version = 0; version < 3; version += 1) {
      await fetch(base, {
        method: "PUT",
        headers: { ...auth, "x-sync-base-version": String(version) },
        body: BYTES,
      });
    }
    const limited = await fetch(base, {
      method: "PUT",
      headers: { ...auth, "x-sync-base-version": "3" },
      body: BYTES,
    });
    expect(limited.status).toBe(429);
  });
});

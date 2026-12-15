import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createUsageWriter } from "#src/usage/usage-writer.ts";
import {
  createMemoryUsedTokenStore,
  loadServedTokens,
  saveServedTokens,
  UsedTokensFileError,
} from "#src/payments/used-tokens.ts";

const NOW_MS = 1_000_000;
const EXPIRES_AT_MS = NOW_MS + 60_000;

describe("createMemoryUsedTokenStore", () => {
  it("refuses a second claim of the same token", () => {
    const store = createMemoryUsedTokenStore();
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(true);
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(false);
    expect(store.isUsed("a")).toBe(true);
    expect(store.isUsed("b")).toBe(false);
  });

  it("refuses to claim a token whose expiry has passed, even one already served", () => {
    const store = createMemoryUsedTokenStore();
    expect(store.claim("fresh", NOW_MS, NOW_MS)).toBe(false);
    store.claim("a", NOW_MS + 10, NOW_MS);
    store.markServed("a");
    expect(store.claim("a", NOW_MS + 10, NOW_MS + 10)).toBe(false);
  });

  it("lets a released claim be claimed again", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("a", EXPIRES_AT_MS, NOW_MS);
    store.release("a");
    expect(store.isUsed("a")).toBe(false);
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(true);
  });

  it("keeps a served token used even after a release attempt", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("a", EXPIRES_AT_MS, NOW_MS);
    store.markServed("a");
    store.release("a");
    expect(store.claim("a", EXPIRES_AT_MS, NOW_MS)).toBe(false);
  });

  it("prunes only entries past their expiry", () => {
    const store = createMemoryUsedTokenStore();
    store.claim("old", NOW_MS + 10, NOW_MS);
    store.markServed("old");
    store.claim("new", EXPIRES_AT_MS, NOW_MS);
    store.markServed("new");
    store.prune(NOW_MS + 10);
    expect(store.isUsed("old")).toBe(false);
    expect(store.isUsed("new")).toBe(true);
  });
});

const TOKEN_A = "a".repeat(32);
const TOKEN_B = "b".repeat(32);

const tempFile = (): string =>
  join(mkdtempSync(join(tmpdir(), "used-tokens-")), "data", "used-tokens.json");

function errorOf(action: () => unknown): UsedTokensFileError {
  try {
    action();
  } catch (error) {
    if (error instanceof UsedTokensFileError) return error;
    throw error;
  }
  throw new Error("expected a UsedTokensFileError");
}

function persistedStore(file: string) {
  const writer = createUsageWriter({
    read: () => store.exportServed(NOW_MS),
    write: (tokens) => saveServedTokens(file, tokens),
    delayMs: 1000,
    onError: (error) => {
      throw error;
    },
  });
  const store = createMemoryUsedTokenStore({ persistence: writer });
  return { store, writer };
}

describe("served tokens across a restart", () => {
  it("refuses a token served before the restart until its expiry, then forgets it", async () => {
    const file = tempFile();
    const { store, writer } = persistedStore(file);
    store.claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS);
    store.markServed(TOKEN_A);
    expect(await writer.flush()).toBe(true);
    const after = createMemoryUsedTokenStore({ served: loadServedTokens(file, NOW_MS) });
    expect(after.isUsed(TOKEN_A)).toBe(true);
    expect(after.claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS + 1)).toBe(false);
    after.prune(EXPIRES_AT_MS);
    expect(after.isUsed(TOKEN_A)).toBe(false);
    expect(after.claim(TOKEN_A, EXPIRES_AT_MS + 1, EXPIRES_AT_MS)).toBe(true);
  });

  it("saves no token claimed but not served: a crash mid-serve leaves it retryable", async () => {
    const file = tempFile();
    const { store, writer } = persistedStore(file);
    store.claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS);
    store.claim(TOKEN_B, EXPIRES_AT_MS, NOW_MS);
    store.markServed(TOKEN_B);
    await writer.flush();
    const reloaded = loadServedTokens(file, NOW_MS);
    expect(reloaded).toEqual([{ tokenId: TOKEN_B, expiresAtMs: EXPIRES_AT_MS }]);
    expect(
      createMemoryUsedTokenStore({ served: reloaded }).claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS),
    ).toBe(true);
  });

  it("writes no entry past its expiry, and loads none", async () => {
    const file = tempFile();
    const store = createMemoryUsedTokenStore({
      served: [
        { tokenId: TOKEN_A, expiresAtMs: NOW_MS + 10 },
        { tokenId: TOKEN_B, expiresAtMs: EXPIRES_AT_MS },
      ],
    });
    await saveServedTokens(file, store.exportServed(NOW_MS + 10));
    expect(readFileSync(file, "utf8")).not.toContain(TOKEN_A);
    writeFileSync(
      file,
      JSON.stringify({ served: { [TOKEN_A]: NOW_MS, [TOKEN_B]: EXPIRES_AT_MS } }),
    );
    expect(loadServedTokens(file, NOW_MS)).toEqual([
      { tokenId: TOKEN_B, expiresAtMs: EXPIRES_AT_MS },
    ]);
  });

  it("asks for a write when a token is served, and not when it is only claimed", () => {
    let requests = 0;
    const store = createMemoryUsedTokenStore({ persistence: { request: () => (requests += 1) } });
    store.claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS);
    store.release(TOKEN_A);
    expect(requests).toBe(0);
    store.claim(TOKEN_A, EXPIRES_AT_MS, NOW_MS);
    store.markServed(TOKEN_A);
    expect(requests).toBe(1);
  });

  it("starts empty when the file is missing", () => {
    expect(loadServedTokens(tempFile(), NOW_MS)).toEqual([]);
  });

  it("stops the start with USED_TOKENS_FILE_CORRUPT on a malformed file, never echoing it", () => {
    const secretLooking = "not-json-but-private-content";
    for (const content of [
      secretLooking,
      JSON.stringify([TOKEN_A]),
      JSON.stringify({ served: { [TOKEN_A]: "soon" } }),
      JSON.stringify({ served: { "not-a-token-id": EXPIRES_AT_MS } }),
    ]) {
      const file = tempFile();
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
      const error = errorOf(() => loadServedTokens(file, NOW_MS));
      expect(error.code).toBe("USED_TOKENS_FILE_CORRUPT");
      expect(error.message).not.toContain(secretLooking);
    }
  });

  it("refuses an unwritable path with USED_TOKENS_FILE_UNWRITABLE", async () => {
    const blocker = join(mkdtempSync(join(tmpdir(), "used-tokens-")), "file");
    writeFileSync(blocker, "");
    await expect(saveServedTokens(join(blocker, "used-tokens.json"), [])).rejects.toMatchObject({
      code: "USED_TOKENS_FILE_UNWRITABLE",
    });
  });
});

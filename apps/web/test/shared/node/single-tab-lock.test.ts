import { describe, expect, it } from "vitest";
import {
  acquireSingleTabLock,
  nodeLockName,
  type LockRequester,
} from "#src/shared/node/single-tab-lock.ts";

// Assumes the Web Locks behaviour: one holder per name, waiters queue, an aborted wait rejects.
function fakeLocks(): LockRequester {
  const held = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const grantNext = (name: string): void => {
    const next = waiting.get(name)?.shift();
    if (next === undefined) held.delete(name);
    else next();
  };
  return {
    request(name, options, callback) {
      return new Promise((resolve, reject) => {
        const grant = (): void => {
          held.add(name);
          void callback().then(() => {
            grantNext(name);
            resolve(undefined);
          });
        };
        if (!held.has(name)) {
          grant();
          return;
        }
        const queue = waiting.get(name) ?? [];
        queue.push(grant);
        waiting.set(name, queue);
        options.signal.addEventListener("abort", () => {
          queue.splice(queue.indexOf(grant), 1);
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    },
  };
}

const NAME = nodeLockName("payasyouask:testnet:abc");

describe("single-tab lock", () => {
  it("names the lock after the storage prefix", () => {
    expect(NAME).toBe("payasyouask-node:payasyouask:testnet:abc");
  });

  it("grants a free prefix", async () => {
    expect(await acquireSingleTabLock(fakeLocks(), NAME, 20)).toHaveProperty("ok");
  });

  it("refuses NODE_IN_OTHER_TAB when another page keeps the prefix past the wait", async () => {
    const locks = fakeLocks();
    await acquireSingleTabLock(locks, NAME, 20);
    expect(await acquireSingleTabLock(locks, NAME, 20)).toEqual({ refuse: "NODE_IN_OTHER_TAB" });
  });

  it("takes over when the other page releases within the wait, as on a reload", async () => {
    const locks = fakeLocks();
    const first = await acquireSingleTabLock(locks, NAME, 20);
    const second = acquireSingleTabLock(locks, NAME, 200);
    if ("ok" in first) setTimeout(first.ok.release, 10);
    expect(await second).toHaveProperty("ok");
  });

  it("rethrows a failure that is not its own timeout", async () => {
    const broken: LockRequester = { request: () => Promise.reject(new Error("SecurityError")) };
    await expect(acquireSingleTabLock(broken, NAME, 20)).rejects.toThrow("SecurityError");
  });
});

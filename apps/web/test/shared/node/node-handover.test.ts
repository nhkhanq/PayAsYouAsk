import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Calls = string[];

function stubBrowser(calls: Calls): void {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("navigator", {
    locks: { request: (_name: string, _options: object, run: () => Promise<void>) => run() },
  });
  vi.stubGlobal("window", {
    location: {
      pathname: "/",
      search: "",
      reload: () => {
        calls.push("reload");
      },
    },
    history: {
      state: null,
      replaceState: (_state: unknown, _title: string, url: string) => {
        calls.push(`address ${url}`);
      },
    },
  });
}

describe("taking the node into this window", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("puts a waiting code back in the address before the reload", async () => {
    const calls: Calls = [];
    stubBrowser(calls);
    const { takeNodeHere } = await import("#src/shared/node/node-handover.ts");
    takeNodeHere("lock", () => "#/redeem/PAYA-A");
    await vi.waitFor(() => {
      expect(calls).toContain("reload");
    });
    expect(calls).toEqual(["address /#/redeem/PAYA-A", "reload"]);
  });

  it("reloads at the same address when no code waits", async () => {
    const calls: Calls = [];
    stubBrowser(calls);
    const { takeNodeHere } = await import("#src/shared/node/node-handover.ts");
    takeNodeHere("lock", () => undefined);
    await vi.waitFor(() => {
      expect(calls).toContain("reload");
    });
    expect(calls).toEqual(["reload"]);
  });
});

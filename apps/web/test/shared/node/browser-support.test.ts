import { describe, expect, it } from "vitest";
import {
  checkBrowserSupport,
  readBrowserEnv,
  type BrowserEnv,
} from "#src/shared/node/browser-support.ts";

const FULL: BrowserEnv = {
  isCrossOriginIsolated: true,
  hasSharedArrayBuffer: true,
  hasWebAssembly: true,
  hasWorker: true,
  hasIndexedDb: true,
  hasWebLocks: true,
};

const FULL_SCOPE = {
  crossOriginIsolated: true,
  SharedArrayBuffer,
  WebAssembly,
  Worker: EventTarget,
  indexedDB: {},
  navigator: { locks: { request: () => Promise.resolve() } },
};

describe("checkBrowserSupport", () => {
  it("supports a page with isolation, shared memory, wasm, workers, IndexedDB and locks", () => {
    expect(checkBrowserSupport(FULL)).toEqual({ supported: true });
  });

  it("refuses PAGE_NOT_ISOLATED for a page without isolation, as on an iPhone (simulated)", () => {
    expect(checkBrowserSupport({ ...FULL, isCrossOriginIsolated: false })).toEqual({
      unsupported: "PAGE_NOT_ISOLATED",
    });
  });

  it.each([
    ["hasSharedArrayBuffer", "NO_SHARED_MEMORY"],
    ["hasWebAssembly", "NO_WEBASSEMBLY"],
    ["hasWorker", "NO_WORKERS"],
    ["hasIndexedDb", "NO_INDEXED_DB"],
    ["hasWebLocks", "NO_WEB_LOCKS"],
  ] as const)("refuses when %s is missing with %s", (name, code) => {
    expect(checkBrowserSupport({ ...FULL, [name]: false })).toEqual({ unsupported: code });
  });
});

describe("readBrowserEnv", () => {
  it("reads every capability from a scope that has them", () => {
    expect(readBrowserEnv(FULL_SCOPE)).toEqual(FULL);
  });

  it("reads crossOriginIsolated missing or false as not isolated", () => {
    expect(readBrowserEnv({ ...FULL_SCOPE, crossOriginIsolated: undefined })).toMatchObject({
      isCrossOriginIsolated: false,
    });
    expect(readBrowserEnv({ ...FULL_SCOPE, crossOriginIsolated: false })).toMatchObject({
      isCrossOriginIsolated: false,
    });
  });

  it("reads an empty scope as missing everything", () => {
    expect(Object.values(readBrowserEnv({}))).toEqual([false, false, false, false, false, false]);
  });

  it("reads a navigator without locks as no Web Locks", () => {
    expect(readBrowserEnv({ ...FULL_SCOPE, navigator: {} })).toMatchObject({ hasWebLocks: false });
  });
});

// Checked before fiber-js loads: new Fiber() allocates a SharedArrayBuffer in its constructor.
export type UnsupportedCode =
  | "PAGE_NOT_ISOLATED"
  | "NO_SHARED_MEMORY"
  | "NO_WEBASSEMBLY"
  | "NO_WORKERS"
  | "NO_INDEXED_DB"
  | "NO_WEB_LOCKS";

export type BrowserEnv = {
  readonly isCrossOriginIsolated: boolean;
  readonly hasSharedArrayBuffer: boolean;
  readonly hasWebAssembly: boolean;
  readonly hasWorker: boolean;
  readonly hasIndexedDb: boolean;
  readonly hasWebLocks: boolean;
};

export type BrowserSupport =
  { readonly supported: true } | { readonly unsupported: UnsupportedCode };

const REQUIREMENTS: readonly (readonly [keyof BrowserEnv, UnsupportedCode])[] = [
  ["isCrossOriginIsolated", "PAGE_NOT_ISOLATED"],
  ["hasSharedArrayBuffer", "NO_SHARED_MEMORY"],
  ["hasWebAssembly", "NO_WEBASSEMBLY"],
  ["hasWorker", "NO_WORKERS"],
  ["hasIndexedDb", "NO_INDEXED_DB"],
  ["hasWebLocks", "NO_WEB_LOCKS"],
];

export function checkBrowserSupport(env: BrowserEnv): BrowserSupport {
  const missing = REQUIREMENTS.find(([name]) => !env[name]);
  return missing === undefined ? { supported: true } : { unsupported: missing[1] };
}

function isPresent(value: unknown): boolean {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

// Read through Reflect: the DOM types declare every one of these present, which is the question.
export function readBrowserEnv(scope: object): BrowserEnv {
  const navigator: unknown = Reflect.get(scope, "navigator");
  const locks: unknown = isPresent(navigator)
    ? Reflect.get(navigator as object, "locks")
    : undefined;
  return {
    isCrossOriginIsolated: Reflect.get(scope, "crossOriginIsolated") === true,
    hasSharedArrayBuffer: typeof Reflect.get(scope, "SharedArrayBuffer") === "function",
    hasWebAssembly: isPresent(Reflect.get(scope, "WebAssembly")),
    hasWorker: typeof Reflect.get(scope, "Worker") === "function",
    hasIndexedDb: isPresent(Reflect.get(scope, "indexedDB")),
    hasWebLocks: isPresent(locks) && typeof Reflect.get(locks as object, "request") === "function",
  };
}

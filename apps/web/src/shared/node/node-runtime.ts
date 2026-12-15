// One node per page, started once, and only after the browser is known to support it.
import {
  createNodeLifecycle,
  type FiberJsInstance,
  type NodeLifecycle,
  type NodeSnapshot,
  type NodeStore,
  type NodeLockResult,
  type UserChannelLogger,
  type VisibilitySource,
} from "@payasyouask/fiber";
import { toBrowserConfig } from "#src/shared/node/browser-config.ts";
import {
  checkBrowserSupport,
  readBrowserEnv,
  type BrowserEnv,
  type UnsupportedCode,
} from "#src/shared/node/browser-support.ts";
import {
  createIndexedDbNodeStore,
  NODE_KEYS_DATABASE_NAME,
  type PageNodeStore,
} from "#src/shared/node/indexed-db-node-store.ts";
import { createPageVisibility } from "#src/shared/node/page-visibility.ts";
import { acquireSingleTabLock, nodeLockName } from "#src/shared/node/single-tab-lock.ts";

export const FIBER_NETWORK = "testnet";
export const START_TIMEOUT_MS = 120_000;
export const PEER_POLL_INTERVAL_MS = 1000;
export const CONNECT_TIMEOUT_MS = 30_000;
export const LOCK_WAIT_MS = 5000;
const DATABASE_PREFIX_BASE = `payasyouask:${FIBER_NETWORK}:`;
const CKB_RPC_PATH = "/ckb";
const INTERVALS = {
  pollIntervalMs: 1000,
  openTimeoutMs: 300_000,
  payTimeoutMs: 60_000,
  closeTimeoutMs: 300_000,
};

export type NodeStatus = NodeSnapshot | { readonly unsupported: UnsupportedCode };

export type LoadedFiber = { readonly fiber: FiberJsInstance; readonly config: string };

export type NodeRuntimeOptions = {
  readonly env: BrowserEnv;
  readonly loadFiber: () => Promise<LoadedFiber>;
  readonly store: NodeStore;
  readonly visibility: VisibilitySource;
  readonly lockStore: () => Promise<NodeLockResult>;
  readonly newDatabasePrefix: () => string;
  readonly logger?: UserChannelLogger;
};

export type NodeRuntime = {
  readonly start: () => Promise<void>;
  readonly getStatus: () => NodeStatus;
  readonly subscribe: (listener: () => void) => () => void;
  readonly lifecycle: () => NodeLifecycle | undefined;
  /** Stops the node for good on this page; a reload starts it again. */
  readonly stop: () => Promise<void>;
};

const STARTING: NodeStatus = { phase: "starting", channels: [] };
const LOAD_FAILED: NodeStatus = { stopped: "NODE_START_FAILED" };

export function createNodeRuntime(options: NodeRuntimeOptions): NodeRuntime {
  const support = checkBrowserSupport(options.env);
  const listeners = new Set<() => void>();
  let status: NodeStatus = "unsupported" in support ? support : STARTING;
  let lifecycle: NodeLifecycle | undefined;
  let startPromise: Promise<void> | undefined;
  let loading: Promise<LoadedFiber> | undefined;
  let isStopRequested = false;

  function setStatus(next: NodeStatus): void {
    status = next;
    for (const listener of listeners) listener();
  }

  async function run(): Promise<void> {
    if ("unsupported" in support) return;
    let loaded: LoadedFiber;
    try {
      loading = options.loadFiber();
      loaded = await loading;
    } catch (error) {
      // Converted to a stopped status: the page explains it and stays usable.
      options.logger?.(`load ${error instanceof Error ? error.name : "UNKNOWN"}`);
      setStatus(LOAD_FAILED);
      return;
    }
    if (isStopRequested) return;
    const created = createNodeLifecycle({
      createFiber: () => loaded.fiber,
      config: loaded.config,
      store: options.store,
      visibility: options.visibility,
      lockStore: options.lockStore,
      newDatabasePrefix: options.newDatabasePrefix,
      startTimeoutMs: START_TIMEOUT_MS,
      peerPollIntervalMs: PEER_POLL_INTERVAL_MS,
      connectTimeoutMs: CONNECT_TIMEOUT_MS,
      intervals: INTERVALS,
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    });
    lifecycle = created;
    created.subscribe(() => {
      setStatus(created.getSnapshot());
    });
    await created.start();
  }

  return {
    start() {
      startPromise ??= run();
      return startPromise;
    },
    getStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    lifecycle: () => lifecycle,
    async stop() {
      isStopRequested = true;
      // Caught only to wait: a load failure is already shown by run().
      await loading?.catch(() => undefined);
      await lifecycle?.stop();
    },
  };
}

// The only path to fiber-js in the app: a dynamic import, so an unsupported browser never loads it.
async function loadBrowserFiber(origin: string): Promise<LoadedFiber> {
  const { createFiberJsInstance } = await import("#src/shared/node/fiber-js-instance.ts");
  const fiber = createFiberJsInstance();
  const config = toBrowserConfig(fiber.getDefaultConfig(FIBER_NETWORK, `${origin}${CKB_RPC_PATH}`));
  return { fiber, config };
}

let pageRuntime: NodeRuntime | undefined;
let pageStore: PageNodeStore | undefined;

export function getPageNodeStore(): PageNodeStore {
  pageStore ??= createIndexedDbNodeStore(() => indexedDB);
  return pageStore;
}

export const PAGE_NODE_LOCK_NAME = nodeLockName(NODE_KEYS_DATABASE_NAME);

export function lockPageNodeStore(): Promise<NodeLockResult> {
  return acquireSingleTabLock(navigator.locks, PAGE_NODE_LOCK_NAME, LOCK_WAIT_MS);
}

export function newPageDatabasePrefix(): string {
  return `${DATABASE_PREFIX_BASE}${crypto.randomUUID()}`;
}

export function getNodeRuntime(): NodeRuntime {
  pageRuntime ??= createNodeRuntime({
    env: readBrowserEnv(globalThis),
    loadFiber: () => loadBrowserFiber(window.location.origin),
    store: getPageNodeStore(),
    visibility: createPageVisibility(document),
    lockStore: lockPageNodeStore,
    newDatabasePrefix: newPageDatabasePrefix,
  });
  return pageRuntime;
}

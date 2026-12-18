// One node per key store: two pages could each save new keys, or race on one storage prefix.
import type { NodeLockResult } from "@payasyouask/fiber";

export type LockRequester = {
  readonly request: (
    name: string,
    options: { readonly mode: "exclusive"; readonly signal: AbortSignal },
    callback: () => Promise<void>,
  ) => Promise<unknown>;
};

export function nodeLockName(storeName: string): string {
  return `payasyouask-node:${storeName}`;
}

// Waits a few seconds so a reloading page can take over from the one unloading.
export function acquireSingleTabLock(
  locks: LockRequester,
  name: string,
  waitMs: number,
): Promise<NodeLockResult> {
  return new Promise<NodeLockResult>((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, waitMs);
    locks
      .request(name, { mode: "exclusive", signal: controller.signal }, () => {
        clearTimeout(timer);
        return new Promise<void>((release) => {
          resolve({
            ok: {
              release: () => {
                release();
              },
            },
          });
        });
      })
      .catch((error: unknown) => {
        // Converted to a refusal only for our own timeout; any other failure is rethrown.
        clearTimeout(timer);
        if (controller.signal.aborted) resolve({ refuse: "NODE_IN_OTHER_TAB" });
        else reject(error instanceof Error ? error : new Error(String(error)));
      });
  });
}

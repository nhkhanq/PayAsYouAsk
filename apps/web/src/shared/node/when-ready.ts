import type { NodeRuntime } from "#src/shared/node/node-runtime.ts";

export type WhenReadyOptions = {
  readonly timeoutMs: number;
  /** A reconnect may still be settling. */
  readonly settleMs: number;
};

export const WHEN_READY_DEFAULTS: WhenReadyOptions = { timeoutMs: 300_000, settleMs: 3000 };

const isReady = (runtime: Pick<NodeRuntime, "getStatus">): boolean => {
  const status = runtime.getStatus();
  return "phase" in status && status.phase === "ready";
};

export function whenNodeReady(
  runtime: Pick<NodeRuntime, "getStatus" | "subscribe">,
  options: WhenReadyOptions = WHEN_READY_DEFAULTS,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const check = (): void => {
      if (isReady(runtime)) {
        settle ??= setTimeout(() => {
          done(true);
        }, options.settleMs);
      } else if (settle !== undefined) {
        clearTimeout(settle);
        settle = undefined;
      }
    };
    const unsubscribe = runtime.subscribe(check);
    const deadline = setTimeout(() => {
      done(false);
    }, options.timeoutMs);
    function done(isNowReady: boolean): void {
      clearTimeout(deadline);
      if (settle !== undefined) clearTimeout(settle);
      unsubscribe();
      resolve(isNowReady);
    }
    check();
  });
}

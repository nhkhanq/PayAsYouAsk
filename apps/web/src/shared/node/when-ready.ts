// Waits until the user's node can pay again: connected, and its tab in front (a hidden tab pauses
// it). Used before sending again a payment that never left the wallet.
import type { NodeRuntime } from "#src/shared/node/node-runtime.ts";

export type WhenReadyOptions = {
  /** How long to wait for the node at most. */
  readonly timeoutMs: number;
  /** How long it must stay ready before a payment is tried: a reconnect may still be settling. */
  readonly settleMs: number;
};

export const WHEN_READY_DEFAULTS: WhenReadyOptions = { timeoutMs: 300_000, settleMs: 3000 };

const isReady = (runtime: Pick<NodeRuntime, "getStatus">): boolean => {
  const status = runtime.getStatus();
  return "phase" in status && status.phase === "ready";
};

/** True once the node has stayed ready for `settleMs`; false when that does not happen in time. */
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

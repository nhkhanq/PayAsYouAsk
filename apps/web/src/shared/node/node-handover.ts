// Only one window may run the node: the one opened last asks, and the running one stops.
import { useSyncExternalStore } from "react";
import type { NodeRuntime } from "#src/shared/node/node-runtime.ts";

export type HandoverState = "none" | "moved" | "taking";

type HandoverMessage = { readonly type: "take" };

const CHANNEL_NAME = "payasyouask-node-handover";

let state: HandoverState = "none";
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;
let isListening = false;

function setState(next: HandoverState): void {
  state = next;
  for (const listener of listeners) listener();
}

function getChannel(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel === "undefined") return undefined;
  channel ??= new BroadcastChannel(CHANNEL_NAME);
  return channel;
}

function isTake(data: unknown): data is HandoverMessage {
  return typeof data === "object" && data !== null && Reflect.get(data, "type") === "take";
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useHandoverState(): HandoverState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => "none",
  );
}

export function listenForHandover(runtime: NodeRuntime): void {
  if (isListening) return;
  isListening = true;
  getChannel()?.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (!isTake(event.data)) return;
    if (!("phase" in runtime.getStatus())) return;
    setState("moved");
    void runtime.stop();
  });
}

// Resolves once no other window holds the node's lock; holding it for no time leaves it free.
function waitUntilFree(lockName: string): Promise<unknown> {
  return navigator.locks.request(lockName, { mode: "exclusive" }, () => Promise.resolve());
}

/** Reloads the page to start the node here, at `hashOnReload` when it gives one. */
export function takeNodeHere(lockName: string, hashOnReload?: () => string | undefined): void {
  if (state === "taking") return;
  setState("taking");
  getChannel()?.postMessage({ type: "take" } satisfies HandoverMessage);
  void waitUntilFree(lockName).then(() => {
    const hash = hashOnReload?.();
    if (hash !== undefined) {
      const { pathname, search } = window.location;
      window.history.replaceState(window.history.state, "", `${pathname}${search}${hash}`);
    }
    window.location.reload();
  });
}

// Moves the in-page node between windows of the same browser: an installed app and a tab, or two
// tabs. Only one may run it (single-tab-lock.ts); the window opened last asks for it, and the one
// running it stops, which frees the lock.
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

/** In the window running the node: stop it when another window asks for it. */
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

/** Asks the window running the node to stop, then starts it here by reloading. */
export function takeNodeHere(lockName: string): void {
  if (state === "taking") return;
  setState("taking");
  getChannel()?.postMessage({ type: "take" } satisfies HandoverMessage);
  void waitUntilFree(lockName).then(() => {
    window.location.reload();
  });
}

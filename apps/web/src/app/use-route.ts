import { useSyncExternalStore } from "react";
import { parseRoute } from "#src/shared/routing/routes.ts";
import type { RouteId } from "#src/shared/routing/routes.ts";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
  };
}

function getHash(): string {
  return window.location.hash;
}

export function useRoute(): RouteId {
  return parseRoute(useSyncExternalStore(subscribe, getHash, () => ""));
}

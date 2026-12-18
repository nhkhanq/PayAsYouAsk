import { useSyncExternalStore } from "react";
import { subscribeToAddress } from "#src/shared/address.ts";
import { parseRoute } from "#src/shared/routes.ts";
import type { PageId } from "#src/shared/routes.ts";

export function useRoute(): PageId {
  return useSyncExternalStore(
    subscribeToAddress,
    () => parseRoute(window.location.pathname),
    () => "home",
  );
}

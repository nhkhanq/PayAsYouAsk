import { useSyncExternalStore } from "react";
import type { SyncStatus } from "#src/features/sync/sync-engine.ts";

export type SyncControls = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getStatus: () => SyncStatus;
  readonly setOff: (isOff: boolean) => void;
  readonly syncNow: () => void;
};

export function useSyncControlsStatus(controls: SyncControls): SyncStatus {
  return useSyncExternalStore(controls.subscribe, controls.getStatus, controls.getStatus);
}

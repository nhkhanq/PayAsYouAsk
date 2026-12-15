import { useSyncExternalStore } from "react";
import {
  getNodeRuntime,
  type NodeRuntime,
  type NodeStatus,
} from "#src/shared/node/node-runtime.ts";

export function useNodeStatus(runtime: NodeRuntime = getNodeRuntime()): NodeStatus {
  return useSyncExternalStore(runtime.subscribe, runtime.getStatus, runtime.getStatus);
}

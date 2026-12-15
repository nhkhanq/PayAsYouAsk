import type { Route } from "#src/http/route.ts";
import type { NodeProbe, NodeReachability } from "#src/payments/node-probe.ts";

export const DEFAULT_HEALTH_PROBE_TIMEOUT_MS = 3000;

export async function probeWithin(
  probeNode: NodeProbe,
  timeoutMs: number,
): Promise<NodeReachability> {
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<NodeReachability>((resolve) => {
    timer = setTimeout(() => {
      resolve("unknown");
    }, timeoutMs);
  });
  try {
    return await Promise.race([probeNode(), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export function healthRoute(
  probeNode: NodeProbe,
  timeoutMs = DEFAULT_HEALTH_PROBE_TIMEOUT_MS,
): Route {
  return async ({ request, path }) => {
    if (request.method !== "GET" || path !== "/health") return undefined;
    const node = await probeWithin(probeNode, timeoutMs);
    return { status: node === "reachable" ? 200 : 503, body: { service: "ok", node } };
  };
}

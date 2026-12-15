import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { FETCH_OPTIONS, isRecord } from "#src/shared/api/service-client.ts";

const OUTPOINT_PATTERN = /^0x[0-9a-f]{72}$/;

/**
 * The service's channel from this reseller for one kind of payment: chat goes where the reseller
 * has the most to forward, holds take another. Undefined: pay without pinning.
 */
export async function fetchServiceChannel(
  fetchFn: FetchFn,
  baseUrl: string,
  resellerPubkey: string,
  field: "chatChannelOutpoint" | "holdChannelOutpoint",
): Promise<string | undefined> {
  try {
    const response = await fetchFn(`${baseUrl}/v1/routes`, { method: "GET", ...FETCH_OPTIONS });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.routes)) return undefined;
    const routes: readonly unknown[] = body.routes;
    const route = routes.find(
      (listed) => isRecord(listed) && listed.resellerPubkey === resellerPubkey,
    );
    const outpoint = isRecord(route) ? route[field] : undefined;
    return typeof outpoint === "string" && OUTPOINT_PATTERN.test(outpoint) ? outpoint : undefined;
  } catch {
    // Without the route the payment is not pinned; it is still one payment of the same invoice.
    return undefined;
  }
}

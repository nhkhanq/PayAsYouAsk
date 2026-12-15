import { FETCH_OPTIONS, isRecord } from "#src/shared/api/service-client.ts";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

export type ShareResult =
  | { readonly ok: { readonly url: string; readonly expiresAtMs: number } }
  | { readonly refuse: string }
  | { readonly unavailable: true };

const SHARE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const CODE_PATTERN = /^[A-Z_]{1,64}$/;
const UNAVAILABLE = { unavailable: true } as const;

export async function shareApp(
  fetchFn: FetchFn,
  origin: string,
  html: string,
): Promise<ShareResult> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetchFn(`${SERVICE_PROXY_PATH}/v1/shares`, {
      ...FETCH_OPTIONS,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ html }),
    });
    body = await response.json();
  } catch {
    return UNAVAILABLE;
  }
  if (!isRecord(body)) return UNAVAILABLE;
  if (response.status === 201) {
    const { id, expiresAtMs } = body;
    if (typeof id !== "string" || !SHARE_ID_PATTERN.test(id) || typeof expiresAtMs !== "number") {
      return UNAVAILABLE;
    }
    return { ok: { url: `${origin}${SERVICE_PROXY_PATH}/v1/shares/${id}`, expiresAtMs } };
  }
  const { error } = body;
  return typeof error === "string" && CODE_PATTERN.test(error) ? { refuse: error } : UNAVAILABLE;
}

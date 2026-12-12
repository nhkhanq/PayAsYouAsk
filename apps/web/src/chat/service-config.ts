// The service is reached through the page's own origin, so it needs no CORS and no exposed headers.
export const SERVICE_PROXY_PATH = "/service";

// The one image model the service offers so far (simulated, placeholder price).
export const IMAGE_MODEL = "test-image-model";

const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;

export function readServicePubkey(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalised = value.toLowerCase();
  return PUBKEY_PATTERN.test(normalised) ? normalised : undefined;
}

export function configuredServicePubkey(): string | undefined {
  const env: Readonly<Record<string, unknown>> = import.meta.env;
  return readServicePubkey(env.VITE_SERVICE_NODE_PUBKEY);
}

// The reseller's Fiber node, which the user's node opens its channel to; set when the app is built.
export type ResellerNode = { readonly pubkey: string; readonly address: string };

export type ResellerNodeRefusalCode =
  "RESELLER_NOT_CONFIGURED" | "RESELLER_PUBKEY_INVALID" | "RESELLER_ADDRESS_NOT_WSS";

export type ResellerNodeResult =
  { readonly ok: ResellerNode } | { readonly refuse: ResellerNodeRefusalCode };

// A compressed secp256k1 key, without 0x, as list_channels spells `pubkey`.
const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;

// The browser node dials out over wss only, and connect_peer needs the peer id.
function isWssMultiaddr(address: string): boolean {
  if (!address.startsWith("/")) return false;
  const parts = address.split("/");
  return parts.includes("wss") && parts.includes("p2p");
}

export function readResellerNode(env: {
  readonly pubkey?: unknown;
  readonly address?: unknown;
}): ResellerNodeResult {
  const { pubkey, address } = env;
  if (
    typeof pubkey !== "string" ||
    pubkey === "" ||
    typeof address !== "string" ||
    address === ""
  ) {
    return { refuse: "RESELLER_NOT_CONFIGURED" };
  }
  const normalised = pubkey.toLowerCase();
  if (!PUBKEY_PATTERN.test(normalised)) return { refuse: "RESELLER_PUBKEY_INVALID" };
  if (!isWssMultiaddr(address)) return { refuse: "RESELLER_ADDRESS_NOT_WSS" };
  return { ok: { pubkey: normalised, address } };
}

export function configuredResellerNode(): ResellerNodeResult {
  const env: Readonly<Record<string, unknown>> = import.meta.env;
  return readResellerNode({
    pubkey: env.VITE_RESELLER_NODE_PUBKEY,
    address: env.VITE_RESELLER_NODE_ADDRESS,
  });
}

export function configuredResellerUrl(): string | undefined {
  const env: Readonly<Record<string, unknown>> = import.meta.env;
  const url = env.VITE_RESELLER_URL;
  return typeof url === "string" && url !== "" ? url : undefined;
}

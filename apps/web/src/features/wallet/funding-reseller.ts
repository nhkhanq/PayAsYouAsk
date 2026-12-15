// The reseller's Fiber node, from build-time settings: without all three, funding is unavailable.
import { SHANNONS_PER_CKB } from "@payasyouask/core";

export type ResellerNode = {
  readonly pubkey: string;
  readonly address: string;
  readonly minFundingShannons: bigint;
};

export type ResellerNodeConfig =
  { readonly ok: ResellerNode } | { readonly unavailable: "FUND_UNAVAILABLE" };

const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;
// A browser node dials out over WebSocket only: the multiaddr must end in ws or wss and a peer id.
const ADDRESS_PATTERN = /^\/\S+\/(?:ws|wss)\/p2p\/[1-9A-HJ-NP-Za-km-z]+$/;
const WHOLE_CKB_PATTERN = /^[1-9][0-9]{0,11}$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function readResellerNode(env: Readonly<Record<string, unknown>>): ResellerNodeConfig {
  const pubkey = text(env.VITE_RESELLER_NODE_PUBKEY).toLowerCase();
  const address = text(env.VITE_RESELLER_NODE_ADDRESS);
  const minCkb = text(env.VITE_RESELLER_MIN_FUNDING_CKB);
  const isValid =
    PUBKEY_PATTERN.test(pubkey) && ADDRESS_PATTERN.test(address) && WHOLE_CKB_PATTERN.test(minCkb);
  if (!isValid) return { unavailable: "FUND_UNAVAILABLE" };
  return { ok: { pubkey, address, minFundingShannons: BigInt(minCkb) * SHANNONS_PER_CKB } };
}

export function pageResellerNode(): ResellerNodeConfig {
  const env: Readonly<Record<string, unknown>> = import.meta.env;
  return readResellerNode(env);
}

// The app's IndexedDB record of the node keys, validated on every read.
import type { KnownChannel, StoredNode } from "@payasyouask/fiber";

export const STORED_NODE_VERSION = 1;
// Prefixes the app must never open: the development page's, and fiber-js's default.
export const RESERVED_DATABASE_PREFIXES: readonly string[] = ["/payasyouask/testnet", "/wasm"];

export type StoredNodeRecord = {
  readonly version: typeof STORED_NODE_VERSION;
  readonly nodeKeyHex: string;
  readonly ckbKeyHex: string;
  readonly databasePrefix: string;
  readonly knownChannels: readonly KnownChannel[];
};

export type StoredNodeCheck =
  { readonly ok: StoredNode } | { readonly refuse: "STORED_NODE_UNREADABLE" };

const KEY_HEX_PATTERN = /^[0-9a-f]{64}$/;
const CHANNEL_ID_PATTERN = /^0x[0-9a-f]{64}$/;
const PUBKEY_PATTERN = /^0[23][0-9a-f]{64}$/;
const UNREADABLE = { refuse: "STORED_NODE_UNREADABLE" } as const;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}

export function toStoredRecord(node: StoredNode): StoredNodeRecord {
  return {
    version: STORED_NODE_VERSION,
    nodeKeyHex: bytesToHex(node.keys.nodeKey),
    ckbKeyHex: bytesToHex(node.keys.ckbKey),
    databasePrefix: node.databasePrefix,
    knownChannels: node.knownChannels.map((channel) => ({ ...channel })),
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readKnownChannel(value: unknown): KnownChannel | undefined {
  if (!isRecord(value)) return undefined;
  const { channelId, peerPubkey, peerAddress } = value;
  if (typeof channelId !== "string" || !CHANNEL_ID_PATTERN.test(channelId)) return undefined;
  if (typeof peerPubkey !== "string" || !PUBKEY_PATTERN.test(peerPubkey)) return undefined;
  if (peerAddress === undefined) return { channelId, peerPubkey };
  if (typeof peerAddress !== "string" || peerAddress === "") return undefined;
  return { channelId, peerPubkey, peerAddress };
}

// The refusal carries no detail, so no key material can reach a message or a log.
export function readStoredNode(value: unknown): StoredNodeCheck {
  if (!isRecord(value) || value.version !== STORED_NODE_VERSION) return UNREADABLE;
  const { nodeKeyHex, ckbKeyHex, databasePrefix, knownChannels } = value;
  if (typeof nodeKeyHex !== "string" || !KEY_HEX_PATTERN.test(nodeKeyHex)) return UNREADABLE;
  if (typeof ckbKeyHex !== "string" || !KEY_HEX_PATTERN.test(ckbKeyHex)) return UNREADABLE;
  if (typeof databasePrefix !== "string" || databasePrefix === "") return UNREADABLE;
  if (RESERVED_DATABASE_PREFIXES.includes(databasePrefix)) return UNREADABLE;
  if (!Array.isArray(knownChannels)) return UNREADABLE;
  const channels = knownChannels.map(readKnownChannel);
  const readable = channels.filter((channel) => channel !== undefined);
  if (readable.length !== channels.length) return UNREADABLE;
  return {
    ok: {
      keys: { nodeKey: hexToBytes(nodeKeyHex), ckbKey: hexToBytes(ckbKeyHex) },
      databasePrefix,
      knownChannels: readable,
    },
  };
}

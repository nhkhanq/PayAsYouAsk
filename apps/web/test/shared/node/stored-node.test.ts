import type { StoredNode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { readStoredNode, toStoredRecord } from "#src/shared/node/stored-node.ts";

const NODE: StoredNode = {
  keys: { nodeKey: new Uint8Array(32).fill(0xab), ckbKey: new Uint8Array(32).fill(0x0c) },
  databasePrefix: "payasyouask:testnet:1f2e",
  knownChannels: [
    {
      channelId: `0x${"11".repeat(32)}`,
      peerPubkey: `03${"e2".repeat(32)}`,
      peerAddress: "/dns4/reseller.example/tcp/443/wss",
    },
    { channelId: `0x${"22".repeat(32)}`, peerPubkey: `02${"e2".repeat(32)}` },
  ],
};
const RECORD = toStoredRecord(NODE);

describe("stored node record", () => {
  it("round-trips keys, prefix and known channels", () => {
    expect(RECORD).toMatchObject({
      version: 1,
      nodeKeyHex: "ab".repeat(32),
      ckbKeyHex: "0c".repeat(32),
    });
    expect(readStoredNode(structuredClone(RECORD))).toEqual({ ok: NODE });
  });

  it.each([
    ["a node key that is too short", { nodeKeyHex: "ab".repeat(31) }],
    ["a CKB key that is not hex", { ckbKeyHex: "zz".repeat(32) }],
    ["an unknown version", { version: 2 }],
    ["an empty prefix", { databasePrefix: "" }],
    ["the development page's prefix", { databasePrefix: "/payasyouask/testnet" }],
    ["fiber-js's default prefix", { databasePrefix: "/wasm" }],
    ["known channels that are not a list", { knownChannels: {} }],
    [
      "a channel with a bad id",
      { knownChannels: [{ channelId: "0x12", peerPubkey: `03${"e2".repeat(32)}` }] },
    ],
    ["a channel without a peer", { knownChannels: [{ channelId: `0x${"11".repeat(32)}` }] }],
    [
      "a channel with an empty address",
      { knownChannels: [{ ...NODE.knownChannels[1], peerAddress: "" }] },
    ],
  ])("refuses STORED_NODE_UNREADABLE for %s", (_, change) => {
    expect(readStoredNode({ ...RECORD, ...change })).toEqual({ refuse: "STORED_NODE_UNREADABLE" });
  });

  it.each(["nodeKeyHex", "ckbKeyHex", "databasePrefix", "knownChannels", "version"])(
    "refuses a record missing %s",
    (field) => {
      const record: Record<string, unknown> = { ...RECORD };
      Reflect.deleteProperty(record, field);
      expect(readStoredNode(record)).toEqual({ refuse: "STORED_NODE_UNREADABLE" });
    },
  );

  it("refuses something that is not a record, and never echoes key material", () => {
    expect(readStoredNode(null)).toEqual({ refuse: "STORED_NODE_UNREADABLE" });
    const refused = readStoredNode({ ...RECORD, version: 9 });
    expect(JSON.stringify(refused)).not.toContain("abab");
  });
});

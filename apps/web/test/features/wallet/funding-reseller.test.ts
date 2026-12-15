import { describe, expect, it } from "vitest";
import { readResellerNode } from "#src/features/wallet/funding-reseller.ts";

const PUBKEY = "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03";
const ADDRESS =
  "/dns4/reseller.example/tcp/443/wss/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa";
const VALID = {
  VITE_RESELLER_NODE_PUBKEY: PUBKEY,
  VITE_RESELLER_NODE_ADDRESS: ADDRESS,
  VITE_RESELLER_MIN_FUNDING_CKB: "200",
};

describe("readResellerNode", () => {
  it("parses valid settings, with the minimum in shannons", () => {
    expect(readResellerNode(VALID)).toEqual({
      ok: { pubkey: PUBKEY, address: ADDRESS, minFundingShannons: 20_000_000_000n },
    });
  });

  it("accepts a local ws address for the development page", () => {
    const address = "/ip4/127.0.0.1/tcp/8228/ws/p2p/QmYuSm9vvbh8bQ1PCeHwj1m8NLhvKRkXhn6TUAbgAvjeAa";
    expect(readResellerNode({ ...VALID, VITE_RESELLER_NODE_ADDRESS: address })).toHaveProperty(
      "ok",
    );
  });

  it.each([
    ["no settings at all", {}],
    ["a missing pubkey", { VITE_RESELLER_NODE_PUBKEY: undefined }],
    ["a pubkey with 0x", { VITE_RESELLER_NODE_PUBKEY: `0x${PUBKEY}` }],
    ["a short pubkey", { VITE_RESELLER_NODE_PUBKEY: PUBKEY.slice(2) }],
    ["an empty address", { VITE_RESELLER_NODE_ADDRESS: "" }],
    ["a tcp address", { VITE_RESELLER_NODE_ADDRESS: ADDRESS.replace("/wss", "") }],
    ["a missing minimum", { VITE_RESELLER_MIN_FUNDING_CKB: undefined }],
    ["a fractional minimum", { VITE_RESELLER_MIN_FUNDING_CKB: "200.5" }],
    ["a zero minimum", { VITE_RESELLER_MIN_FUNDING_CKB: "0" }],
    ["a minimum that is not a number", { VITE_RESELLER_MIN_FUNDING_CKB: "lots" }],
  ])("is unavailable with %s", (_name, change) => {
    const env = Object.keys(change).length === 0 ? {} : { ...VALID, ...change };
    expect(readResellerNode(env)).toEqual({ unavailable: "FUND_UNAVAILABLE" });
  });
});

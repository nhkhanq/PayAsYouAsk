import { describe, expect, it } from "vitest";
import { readResellerNode } from "#src/shared/api/reseller-node.ts";

const PUBKEY = `02${"ab".repeat(32)}`;
const ADDRESS =
  "/dns4/reseller.example/tcp/443/wss/p2p/QmbKeGhDBd5ZXRfqkC8dUvU7yJq7Ndb8c6Sm9zgeWyEyHF";

describe("readResellerNode", () => {
  it("accepts a compressed public key and a wss multiaddr", () => {
    expect(readResellerNode({ pubkey: PUBKEY, address: ADDRESS })).toEqual({
      ok: { pubkey: PUBKEY, address: ADDRESS },
    });
  });

  it("keeps the key in lower case, as the node lists it", () => {
    expect(readResellerNode({ pubkey: PUBKEY.toUpperCase(), address: ADDRESS })).toEqual({
      ok: { pubkey: PUBKEY, address: ADDRESS },
    });
  });

  it.each([
    ["no key", { address: ADDRESS }],
    ["no address", { pubkey: PUBKEY }],
    ["empty values", { pubkey: "", address: "" }],
  ])("refuses %s as not configured", (_case, env) => {
    expect(readResellerNode(env)).toEqual({ refuse: "RESELLER_NOT_CONFIGURED" });
  });

  it.each([
    ["a short key", `02${"ab".repeat(31)}`],
    ["an uncompressed prefix", `04${"ab".repeat(32)}`],
    ["a 0x prefix", `0x02${"ab".repeat(32)}`],
    ["non-hex characters", `02${"zz".repeat(32)}`],
  ])("refuses %s", (_case, pubkey) => {
    expect(readResellerNode({ pubkey, address: ADDRESS })).toEqual({
      refuse: "RESELLER_PUBKEY_INVALID",
    });
  });

  it.each([
    [
      "a plain ws address",
      "/dns4/reseller.example/tcp/8228/ws/p2p/QmbKeGhDBd5ZXRfqkC8dUvU7yJq7Ndb8c6Sm9zgeWyEyHF",
    ],
    ["a tcp address", "/ip4/127.0.0.1/tcp/8228/p2p/QmbKeGhDBd5ZXRfqkC8dUvU7yJq7Ndb8c6Sm9zgeWyEyHF"],
    ["a URL", "wss://reseller.example"],
    ["a wss address without a peer id", "/dns4/reseller.example/tcp/443/wss"],
  ])("refuses %s as not wss", (_case, address) => {
    expect(readResellerNode({ pubkey: PUBKEY, address })).toEqual({
      refuse: "RESELLER_ADDRESS_NOT_WSS",
    });
  });
});

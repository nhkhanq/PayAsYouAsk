import { ccc } from "@ckb-ccc/core";
import { afterAll, describe, expect, it } from "vitest";
import { parseWithdrawAddress } from "#src/features/wallet/withdraw-address.ts";

// Never reached: parsing an address is offline, so any request to this URL would fail the test.
const owner = ccc.ClientPublicTestnet.open({ urls: ["http://127.0.0.1:9/unreachable"] });
const client = owner.value;
const SECP256K1_CODE_HASH = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8";
const JOYID_CODE_HASH = "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac";
const SECP256K1_ADDRESS =
  "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthyw" +
  "aa50xwsq0efx5ueqldalx4sr4n7rem4cv8cngq3kcyk4ydl";
const JOYID_ADDRESS =
  "ckt1qrfrwcdnvssswdwpn3s9v8fp87emat306ctjwsm3nmlkjg" +
  "8qyza2cqgqqx46h2at4w46h2at4w46h2at4w46h2at4v3wfpg6";
const MAINNET_ADDRESS =
  "ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthyw" +
  "aa50xwsq0efx5ueqldalx4sr4n7rem4cv8cngq3kc2y7t88";

afterAll(async () => {
  await owner.dispose();
});

describe("parseWithdrawAddress", () => {
  it("reads a testnet secp256k1 address to its lock script", async () => {
    expect(await parseWithdrawAddress(` ${SECP256K1_ADDRESS} `, client)).toEqual({
      ok: {
        code_hash: SECP256K1_CODE_HASH,
        hash_type: "type",
        args: "0xf949a9cc83edefcd580eb3f0f3bae187c4d008db",
      },
    });
  });

  it("reads a testnet JoyID address to the JoyID lock", async () => {
    expect(await parseWithdrawAddress(JOYID_ADDRESS, client)).toEqual({
      ok: { code_hash: JOYID_CODE_HASH, hash_type: "type", args: `0x0001${"ab".repeat(20)}` },
    });
  });

  it("refuses a mainnet address as ADDRESS_NETWORK_MISMATCH", async () => {
    expect(await parseWithdrawAddress(MAINNET_ADDRESS, client)).toEqual({
      refuse: "ADDRESS_NETWORK_MISMATCH",
    });
  });

  it.each([
    ["a bad checksum", `${SECP256K1_ADDRESS.slice(0, -1)}q`],
    ["garbage", "not an address"],
    ["an empty string", ""],
  ])("refuses %s as ADDRESS_INVALID", async (_case, address) => {
    expect(await parseWithdrawAddress(address, client)).toEqual({ refuse: "ADDRESS_INVALID" });
  });
});

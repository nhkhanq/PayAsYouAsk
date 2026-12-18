import { ccc } from "@ckb-ccc/core";
import { afterAll, describe, expect, it } from "vitest";
import {
  checkTestnetAddress,
  createCccVoucherWallet,
  deserializeTransaction,
  openTestnetClient,
  serializeTransaction,
} from "#src/wallet/ccc-voucher-wallet.ts";

// Port 1 on loopback: nothing listens, so any call that tried the network would fail the test.
const OFFLINE_URL = "http://127.0.0.1:1/";
const THROWAWAY_KEY = `0x${"11".repeat(32)}`;

const testnet = openTestnetClient(OFFLINE_URL);
const mainnet = ccc.ClientPublicMainnet.open({ urls: [OFFLINE_URL] });

afterAll(async () => {
  await Promise.all([testnet.dispose(), mainnet.dispose()]);
});

const addressOn = (client: ccc.Client): Promise<string> =>
  new ccc.SignerCkbPrivateKey(client, THROWAWAY_KEY).getRecommendedAddress();

describe("checkTestnetAddress (offline)", () => {
  it("accepts a testnet address", async () => {
    const address = await addressOn(testnet.value);
    expect(address.startsWith("ckt1")).toBe(true);
    expect(await checkTestnetAddress(testnet.value, address)).toEqual({ ok: true });
  });

  it("refuses a mainnet address with ADDRESS_NETWORK_MISMATCH", async () => {
    const address = await addressOn(mainnet.value);
    expect(await checkTestnetAddress(testnet.value, address)).toEqual({
      refuse: "ADDRESS_NETWORK_MISMATCH",
    });
  });

  it("refuses garbage and a testnet address with one character changed", async () => {
    const address = await addressOn(testnet.value);
    const changed = `${address.slice(0, -1)}${address.endsWith("q") ? "p" : "q"}`;
    expect(await checkTestnetAddress(testnet.value, "not an address")).toEqual({
      refuse: "ADDRESS_INVALID",
    });
    expect(await checkTestnetAddress(testnet.value, changed)).toEqual({
      refuse: "ADDRESS_INVALID",
    });
  });
});

describe("signed transaction serialisation (offline)", () => {
  it("keeps the hash with witnesses through a round trip", async () => {
    const { script: lock } = await ccc.Address.fromString(
      await addressOn(testnet.value),
      testnet.value,
    );
    const tx = ccc.Transaction.from({
      inputs: [{ previousOutput: { txHash: `0x${"22".repeat(32)}`, index: 0 } }],
      outputs: [{ capacity: 20_000_000_000n, lock }],
      witnesses: ["0x1234"],
    });
    const restored = deserializeTransaction(serializeTransaction(tx));
    expect(restored.hash()).toBe(tx.hash());
    expect(restored.hashFull()).toBe(tx.hashFull());
    expect(restored.outputs[0]?.capacity).toBe(20_000_000_000n);
  });
});

describe("reserving a transfer's inputs (offline)", () => {
  it("marks every input of the signed transaction unusable in the client's cache", async () => {
    const owner = openTestnetClient(OFFLINE_URL);
    try {
      const client = owner.value;
      const wallet = createCccVoucherWallet({ client, voucherWalletKey: THROWAWAY_KEY });
      const inputs = [0, 1].map((index) => ({ txHash: `0x${"33".repeat(32)}`, index }));
      const tx = ccc.Transaction.from({
        inputs: inputs.map((previousOutput) => ({ previousOutput })),
        outputs: [
          {
            capacity: 20_000_000_000n,
            lock: { codeHash: `0x${"44".repeat(32)}`, hashType: "type", args: "0x" },
          },
        ],
      });
      const untouched = { txHash: `0x${"55".repeat(32)}`, index: 0 };
      await wallet.reserveInputs(serializeTransaction(tx));
      for (const outPoint of inputs) expect(await client.cache.isUnusable(outPoint)).toBe(true);
      expect(await client.cache.isUnusable(untouched)).toBe(false);
    } finally {
      await owner.dispose();
    }
  });
});

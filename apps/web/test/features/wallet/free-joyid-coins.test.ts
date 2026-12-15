import type { CkbJsonRpcTransaction, Script } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  prepareFreeCoins,
  SELF_TRANSFER_FEE_SHANNONS,
  type FreeCoinsDeps,
} from "#src/features/wallet/free-joyid-coins.ts";

const WALLET: Script = {
  code_hash: `0x${"d2".repeat(32)}`,
  hash_type: "type",
  args: `0x0001${"aa".repeat(20)}`,
};
const OTHER: Script = { ...WALLET, args: `0x0001${"bb".repeat(20)}` };
const IN_SHANNONS = 500n * 100_000_000n;

function transfer(lock: Script, capacity: bigint, witness = "0x"): CkbJsonRpcTransaction {
  return {
    version: "0x0",
    cell_deps: [],
    header_deps: [],
    inputs: [{ previous_output: { tx_hash: `0x${"11".repeat(32)}`, index: "0x0" }, since: "0x0" }],
    outputs: [{ capacity: `0x${capacity.toString(16)}`, lock, type: null }],
    outputs_data: ["0x"],
    witnesses: [witness],
  };
}

function setup(signedTx: CkbJsonRpcTransaction | undefined) {
  const sent: CkbJsonRpcTransaction[] = [];
  const deps: FreeCoinsDeps = {
    joyId: {
      isInstalledApp: () => false,
      connect: () =>
        Promise.resolve({ ok: { address: "ckt1joyid", keyType: "main_key" } as never }),
      openSigning: () => ({ outcome: Promise.resolve({ signed: {} }), cancel: () => undefined }),
    },
    appName: "PayAsYouAsk",
    redirectUrl: "https://example.test/",
    nowMs: () => 0,
    sleep: () => Promise.resolve(),
    chain: {
      lockOf: () => Promise.resolve(WALLET),
      joyIdCellDeps: () => Promise.resolve([]),
      balanceShannons: () => Promise.resolve(IN_SHANNONS),
      inputCells: () => Promise.resolve([]),
      signRequestTx: (tx) => Promise.resolve({ tx: tx as never, witnessIndexes: [0] }),
      signedTx: () => signedTx,
      buildSelfTransfer: () =>
        Promise.resolve(transfer(WALLET, IN_SHANNONS - SELF_TRANSFER_FEE_SHANNONS)),
      inputCapacity: () => Promise.resolve(IN_SHANNONS),
      sendTransaction: (tx) => {
        sent.push(tx);
        return Promise.resolve(`0x${"22".repeat(32)}`);
      },
      transactionStatus: () => Promise.resolve("committed"),
    },
  };
  return { deps, sent };
}

async function signWith(signedTx: CkbJsonRpcTransaction | undefined) {
  const { deps, sent } = setup(signedTx);
  const prepared = await prepareFreeCoins(deps);
  if (prepared.kind !== "awaiting-signature") throw new Error(prepared.kind);
  return { outcome: await prepared.sign(), sent };
}

describe("freeing JoyID coins", () => {
  it("sends the signed self transfer and reports it freed once committed", async () => {
    const signed = transfer(WALLET, IN_SHANNONS - SELF_TRANSFER_FEE_SHANNONS, "0xabcd");
    const { outcome, sent } = await signWith(signed);
    expect(outcome).toEqual({ kind: "freed", txHash: `0x${"22".repeat(32)}` });
    expect(sent).toEqual([signed]);
  });

  it("sends nothing when the signed transaction pays another lock", async () => {
    const { outcome, sent } = await signWith(
      transfer(OTHER, IN_SHANNONS - SELF_TRANSFER_FEE_SHANNONS, "0xabcd"),
    );
    expect(outcome).toEqual({ kind: "refused", code: "FREE_TX_CHANGED" });
    expect(sent).toEqual([]);
  });

  it("sends nothing when the signed transaction leaves more than the fee out", async () => {
    const { outcome, sent } = await signWith(
      transfer(WALLET, IN_SHANNONS - 2n * SELF_TRANSFER_FEE_SHANNONS, "0xabcd"),
    );
    expect(outcome).toEqual({ kind: "refused", code: "FREE_TX_CHANGED" });
    expect(sent).toEqual([]);
  });
});

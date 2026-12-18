import { SHANNONS_PER_CKB } from "@payasyouask/core";
import type { CkbJsonRpcTransaction, Script } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import {
  checkFundingSpend,
  outputCells,
  sameFundingStructure,
  type FundingCell,
} from "#src/features/wallet/funding-checks.ts";

const WALLET: Script = {
  code_hash: "0xd23761b364210735c19c60561d213fb3beae2fd6172743719eff6920e020baac",
  hash_type: "type",
  args: "0x0001f949a9cc83edefcd580eb3f0f3bae187c4d008db",
};
const RESELLER: Script = { ...WALLET, args: "0x0001aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
const FUNDING_LOCK: Script = {
  code_hash: "0x6c67887fe201ee0c7853f1682c0b77c0e6214044c156c7558269390a8afa6d7c",
  hash_type: "type",
  args: "0x00ab",
};
const ckb = (amount: bigint): bigint => amount * SHANNONS_PER_CKB;
const FUNDING = ckb(200n);
const FEE_CAP = ckb(1n);
const FEE = 5_000n;

const cell = (lock: Script, capacityShannons: bigint): FundingCell => ({ lock, capacityShannons });

function spend(inputs: readonly FundingCell[], outputs: readonly FundingCell[]) {
  return checkFundingSpend({
    inputs,
    outputs,
    walletLock: WALLET,
    fundingShannons: FUNDING,
    feeCapShannons: FEE_CAP,
  });
}

const TX: CkbJsonRpcTransaction = {
  version: "0x0",
  cell_deps: [
    {
      out_point: { tx_hash: `0x${"4d".repeat(32)}`, index: "0x0" },
      dep_type: "dep_group",
    },
  ],
  header_deps: [],
  inputs: [{ previous_output: { tx_hash: `0x${"9a".repeat(32)}`, index: "0x1" }, since: "0x0" }],
  outputs: [
    { capacity: "0x6fc23ac00", lock: FUNDING_LOCK, type: null },
    { capacity: "0x1bf08eb000", lock: WALLET, type: null },
  ],
  outputs_data: ["0x", "0x"],
  witnesses: ["0x", "0x"],
};

describe("checkFundingSpend", () => {
  it("accepts a wallet that loses exactly the funding plus a fee under the cap", () => {
    const inputs = [cell(WALLET, ckb(1000n)), cell(RESELLER, ckb(100n))];
    const outputs = [cell(FUNDING_LOCK, ckb(300n)), cell(WALLET, ckb(800n) - FEE)];
    expect(spend(inputs, outputs)).toEqual({ ok: { spentShannons: FUNDING + FEE } });
  });

  it("refuses FUND_SPEND_ABOVE_AMOUNT when the change back to the wallet was removed", () => {
    const inputs = [cell(WALLET, ckb(1000n))];
    expect(spend(inputs, [cell(FUNDING_LOCK, ckb(1000n) - FEE)])).toEqual({
      refuse: "FUND_SPEND_ABOVE_AMOUNT",
    });
  });

  it("refuses FUND_SPEND_ABOVE_AMOUNT when an extra output pays someone else", () => {
    const inputs = [cell(WALLET, ckb(1000n))];
    const outputs = [
      cell(FUNDING_LOCK, FUNDING),
      cell(RESELLER, ckb(50n)),
      cell(WALLET, ckb(750n) - FEE),
    ];
    expect(spend(inputs, outputs)).toEqual({ refuse: "FUND_SPEND_ABOVE_AMOUNT" });
  });

  it("refuses FUND_SPEND_ABOVE_AMOUNT when a wallet input carries a type script or data", () => {
    const inputs = [{ ...cell(WALLET, ckb(1000n)), isPlain: false }];
    const outputs = [cell(FUNDING_LOCK, FUNDING), cell(WALLET, ckb(800n) - FEE)];
    expect(spend(inputs, outputs)).toEqual({ refuse: "FUND_SPEND_ABOVE_AMOUNT" });
  });

  it("counts only inputs under the wallet lock", () => {
    const inputs = [cell(WALLET, ckb(300n)), cell(RESELLER, ckb(5000n))];
    const outputs = [cell(FUNDING_LOCK, ckb(300n)), cell(WALLET, ckb(100n) - FEE)];
    expect(spend(inputs, outputs)).toEqual({ ok: { spentShannons: FUNDING + FEE } });
  });

  it("refuses FUND_NO_WALLET_INPUT when no input is under the wallet lock", () => {
    expect(spend([cell(RESELLER, ckb(500n))], [cell(FUNDING_LOCK, ckb(500n))])).toEqual({
      refuse: "FUND_NO_WALLET_INPUT",
    });
  });

  it("reads output capacities from the transaction's hex", () => {
    expect(outputCells(TX).map((output) => output.capacityShannons)).toEqual([
      ckb(300n),
      ckb(1200n),
    ]);
  });
});

describe("sameFundingStructure", () => {
  it("is true when only the witnesses differ, or hex differs only in case and padding", () => {
    const signed = { ...TX, witnesses: [`0x${"ab".repeat(40)}`, "0x"] };
    expect(sameFundingStructure(TX, signed)).toBe(true);
    const outputs = TX.outputs.map((output) => ({
      lock: output.lock,
      capacity: output.capacity.toUpperCase().replace("0X", "0x"),
    }));
    expect(sameFundingStructure(TX, { ...TX, outputs })).toBe(true);
  });

  it.each([
    ["inputs", { inputs: [] }],
    ["outputs", { outputs: TX.outputs.slice(0, 1) }],
    ["outputs_data", { outputs_data: ["0x00", "0x"] }],
    ["cell_deps", { cell_deps: [] }],
    ["header_deps", { header_deps: [`0x${"11".repeat(32)}`] }],
    ["an output's lock", { outputs: [TX.outputs[0], { ...TX.outputs[1], lock: RESELLER }] }],
  ])("is false when %s changed", (_name, change) => {
    expect(sameFundingStructure(TX, { ...TX, ...change } as CkbJsonRpcTransaction)).toBe(false);
  });
});

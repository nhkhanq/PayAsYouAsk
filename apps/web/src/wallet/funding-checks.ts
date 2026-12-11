// Checks on the funding transaction fnn built, before JoyID signs it and before it is submitted.
import type { CkbJsonRpcTransaction, Script } from "@payasyouask/fiber";

/** `isPlain: false` marks a cell with a type script or data, such as a token or an NFT. */
export type FundingCell = {
  readonly lock: Script;
  readonly capacityShannons: bigint;
  readonly isPlain?: boolean;
};

export type SpendRefusalCode = "FUND_SPEND_ABOVE_AMOUNT" | "FUND_NO_WALLET_INPUT";

export type SpendCheck =
  { readonly ok: { readonly spentShannons: bigint } } | { readonly refuse: SpendRefusalCode };

export function sameScript(a: Script, b: Script): boolean {
  return (
    a.hash_type === b.hash_type &&
    a.code_hash.toLowerCase() === b.code_hash.toLowerCase() &&
    a.args.toLowerCase() === b.args.toLowerCase()
  );
}

export function outputCells(tx: CkbJsonRpcTransaction): readonly FundingCell[] {
  return tx.outputs.map((output) => ({
    lock: output.lock,
    capacityShannons: BigInt(output.capacity),
  }));
}

const walletTotal = (cells: readonly FundingCell[], walletLock: Script): bigint =>
  cells
    .filter((cell) => sameScript(cell.lock, walletLock))
    .reduce((sum, cell) => sum + cell.capacityShannons, 0n);

// What the wallet loses is its inputs minus the change paid back to it; it may not exceed the
// amount asked plus the fee cap, whatever else the transaction does.
export function checkFundingSpend(input: {
  readonly inputs: readonly FundingCell[];
  readonly outputs: readonly FundingCell[];
  readonly walletLock: Script;
  readonly fundingShannons: bigint;
  readonly feeCapShannons: bigint;
}): SpendCheck {
  const { walletLock } = input;
  if (!input.inputs.some((cell) => sameScript(cell.lock, walletLock))) {
    return { refuse: "FUND_NO_WALLET_INPUT" };
  }
  const walletInputs = input.inputs.filter((cell) => sameScript(cell.lock, walletLock));
  if (walletInputs.some((cell) => cell.isPlain === false))
    return { refuse: "FUND_SPEND_ABOVE_AMOUNT" };
  const spentShannons =
    walletTotal(input.inputs, walletLock) - walletTotal(input.outputs, walletLock);
  return spentShannons > input.fundingShannons + input.feeCapShannons
    ? { refuse: "FUND_SPEND_ABOVE_AMOUNT" }
    : { ok: { spentShannons } };
}

const hex = (value: string): string => value.toLowerCase();
const quantity = (value: string): string => BigInt(value).toString();
const scriptKey = (script: Script | null | undefined): string | null =>
  script === null || script === undefined
    ? null
    : `${hex(script.code_hash)}:${script.hash_type}:${hex(script.args)}`;

// Hex is compared by value, so "0x0A" and "0xa" match, and a missing type script equals null.
function structureOf(tx: CkbJsonRpcTransaction): string {
  return JSON.stringify([
    quantity(tx.version),
    tx.cell_deps.map((dep) => [
      hex(dep.out_point.tx_hash),
      quantity(dep.out_point.index),
      dep.dep_type,
    ]),
    tx.header_deps.map(hex),
    tx.inputs.map((input) => [
      hex(input.previous_output.tx_hash),
      quantity(input.previous_output.index),
      quantity(input.since),
    ]),
    tx.outputs.map((output) => [
      quantity(output.capacity),
      scriptKey(output.lock),
      scriptKey(output.type),
    ]),
    tx.outputs_data.map(hex),
  ]);
}

export function sameFundingStructure(a: CkbJsonRpcTransaction, b: CkbJsonRpcTransaction): boolean {
  return structureOf(a) === structureOf(b);
}

import { ccc } from "@ckb-ccc/core";
import { SHANNONS_PER_CKB, type PollOutcome } from "@payasyouask/core";
import {
  FiberRpcError,
  type CellDep,
  type Channel,
  type CkbJsonRpcTransaction,
  type ExternalOpenResult,
  type KnownChannel,
  type Script,
  type UserChannelOps,
} from "@payasyouask/fiber";
import type { ResellerNode } from "#src/features/wallet/funding-reseller.ts";
import {
  checkFundingSpend,
  outputCells,
  sameFundingStructure,
  sameScript,
  type FundingCell,
  type SpendRefusalCode,
} from "#src/features/wallet/funding-checks.ts";
import {
  SELF_TRANSFER_FEE_SHANNONS,
  type SelfTransferChain,
} from "#src/features/wallet/free-joyid-coins.ts";
import type {
  ConnectResult,
  SigningSession,
  SignRequest,
} from "#src/features/wallet/joyid-popup.ts";
import { toCccScript, toFiberScript } from "#src/features/wallet/withdraw-address.ts";

// Below fnn's 5-minute external_funding_timeout_seconds (external-funding.md:35).
export const SIGN_DEADLINE_MS = 240_000;
export const FEE_CAP_SHANNONS = SHANNONS_PER_CKB;
// The fee rate the testnet run used (shannons per 1000 bytes).
export const FUNDING_FEE_RATE = 3000n;
// The change cell back to JoyID needs at least 61 CKB of capacity.
export const BALANCE_MARGIN_SHANNONS = 62n * SHANNONS_PER_CKB;

export type FundRefusalCode =
  | "FUND_UNAVAILABLE"
  | "FUND_BELOW_MINIMUM"
  | "JOYID_POPUP_UNSUPPORTED"
  | "JOYID_POPUP_BLOCKED"
  | "JOYID_SUB_KEY_UNSUPPORTED"
  | "JOYID_BALANCE_TOO_LOW"
  | "FUND_OPEN_REFUSED"
  | "FUND_WALLET_CELLS_HELD"
  | "FUND_TX_CHANGED"
  | SpendRefusalCode;

/** `not-funded` only once the abandon is confirmed; `unconfirmed` is "we can't confirm yet". */
export type FundOutcome =
  | { readonly kind: "refused"; readonly code: FundRefusalCode }
  | { readonly kind: "connect-cancelled" }
  | { readonly kind: "not-funded" }
  | { readonly kind: "funded"; readonly channel: Channel }
  | {
      readonly kind: "unconfirmed";
      readonly stage: "abandon" | "ready";
      readonly channelId: string;
    };

/** `confirming` once submitted (no way back); `ended` when the deadline abandoned it. */
export type SessionUpdate =
  { readonly stage: "confirming" } | { readonly stage: "ended"; readonly outcome: FundOutcome };

export type FundingSession = {
  readonly channelId: string;
  /** Opens JoyID at once, so it must run inside the tap. A blocked popup keeps the session. */
  readonly sign: () => Promise<FundOutcome>;
  readonly cancel: () => Promise<FundOutcome>;
  readonly watch: (listener: (update: SessionUpdate) => void) => void;
};

export type PrepareResult =
  FundOutcome | { readonly kind: "awaiting-signature"; readonly session: FundingSession };

export type JoyIdPort = {
  readonly isInstalledApp: () => boolean;
  readonly connect: () => Promise<ConnectResult>;
  readonly openSigning: (request: SignRequest, deadlineMs: number) => SigningSession;
};

export type FundingChain = {
  readonly lockOf: (address: string) => Promise<Script>;
  readonly joyIdCellDeps: () => Promise<readonly CellDep[]>;
  readonly balanceShannons: (lock: Script) => Promise<bigint>;
  readonly inputCells: (tx: CkbJsonRpcTransaction) => Promise<readonly FundingCell[]>;
  readonly signRequestTx: (
    tx: CkbJsonRpcTransaction,
    lock: Script,
  ) => Promise<Pick<SignRequest, "tx" | "witnessIndexes">>;
  readonly signedTx: (signed: unknown) => CkbJsonRpcTransaction | undefined;
};

export type FundingOps = Pick<
  UserChannelOps,
  "openForExternalFunding" | "submitFunding" | "waitForFunding" | "abandonOpening"
>;

export type FundFromJoyIdDeps = {
  readonly joyId: JoyIdPort;
  readonly chain: FundingChain & Partial<SelfTransferChain>;
  readonly ops: () => FundingOps | undefined;
  readonly rememberChannel: (channel: KnownChannel) => Promise<void>;
  readonly reseller: ResellerNode | undefined;
  readonly appName: string;
  readonly redirectUrl: string;
  readonly nowMs: () => number;
  readonly logger?: (line: string) => void;
};

const refused = (code: FundRefusalCode): FundOutcome => ({ kind: "refused", code });

const isRpcRefusal = (error: unknown): boolean =>
  error instanceof FiberRpcError && error.code === "RPC_ERROR";

// The node found too little of the wallet's CKB to spend: the balance check passed, so its coins
// are still held as inputs of an earlier funding transaction the node keeps re-sending.
const isWalletCellsHeld = (error: unknown): boolean =>
  isRpcRefusal(error) && error instanceof Error && /need more capacity/i.test(error.message);

function afterAbandon(outcome: PollOutcome<Channel | undefined>, channelId: string): FundOutcome {
  if (outcome.outcome === "reached") return { kind: "not-funded" };
  // A funded listing after an abandon means the funding went out after all: watch it get ready.
  const stage = outcome.outcome === "failed" ? "ready" : "abandon";
  return { kind: "unconfirmed", stage, channelId };
}

function afterReady(outcome: PollOutcome<Channel | undefined>, channelId: string): FundOutcome {
  const channel = outcome.lastObserved;
  return outcome.outcome === "reached" && channel !== undefined
    ? { kind: "funded", channel }
    : { kind: "unconfirmed", stage: "ready", channelId };
}

export async function resumeFunding(
  deps: Pick<FundFromJoyIdDeps, "ops">,
  outcome: Extract<FundOutcome, { readonly kind: "unconfirmed" }>,
  signal?: AbortSignal,
): Promise<FundOutcome> {
  const ops = deps.ops();
  if (ops === undefined) return outcome;
  const { channelId } = outcome;
  return outcome.stage === "abandon"
    ? afterAbandon(await ops.abandonOpening(channelId), channelId)
    : afterReady(
        await ops.waitForFunding(channelId, signal === undefined ? {} : { signal }),
        channelId,
      );
}

export async function prepareFunding(
  deps: FundFromJoyIdDeps,
  fundingShannons: bigint,
): Promise<PrepareResult> {
  const { reseller, chain, logger } = deps;
  const ops = deps.ops();
  if (reseller === undefined || ops === undefined) return refused("FUND_UNAVAILABLE");
  if (deps.joyId.isInstalledApp()) return refused("JOYID_POPUP_UNSUPPORTED");
  if (fundingShannons < reseller.minFundingShannons) return refused("FUND_BELOW_MINIMUM");

  const connected = await deps.joyId.connect();
  if ("cancelled" in connected) return { kind: "connect-cancelled" };
  if ("refuse" in connected) return refused(connected.refuse);
  const { address, keyType } = connected.ok;
  // A sub key needs CoTA cell deps that a frozen funding transaction cannot take.
  if (keyType.startsWith("sub_")) return refused("JOYID_SUB_KEY_UNSUPPORTED");

  const walletLock = await chain.lockOf(address);
  const balanceShannons = await chain.balanceShannons(walletLock);
  if (balanceShannons < fundingShannons + BALANCE_MARGIN_SHANNONS) {
    return refused("JOYID_BALANCE_TOO_LOW");
  }

  let opened: ExternalOpenResult;
  try {
    opened = await ops.openForExternalFunding({
      peerPubkey: reseller.pubkey,
      peerAddress: reseller.address,
      fundingShannons,
      minFundingShannons: reseller.minFundingShannons,
      walletLock,
      walletCellDeps: await chain.joyIdCellDeps(),
      fundingFeeRate: FUNDING_FEE_RATE,
    });
  } catch (error) {
    // Converted to an outcome: after three refusals nothing was opened; other errors are rethrown.
    if (isWalletCellsHeld(error)) return refused("FUND_WALLET_CELLS_HELD");
    if (isRpcRefusal(error)) return refused("FUND_OPEN_REFUSED");
    throw error;
  }
  if ("refuse" in opened) return refused("FUND_BELOW_MINIMUM");
  const { channelId, unsignedFundingTx } = opened.opened;
  const deadlineAtMs = deps.nowMs() + SIGN_DEADLINE_MS;
  const abandon = async (): Promise<FundOutcome> =>
    afterAbandon(await ops.abandonOpening(channelId), channelId);

  let request: SignRequest;
  try {
    const spend = checkFundingSpend({
      inputs: await chain.inputCells(unsignedFundingTx),
      outputs: outputCells(unsignedFundingTx),
      walletLock,
      fundingShannons,
      feeCapShannons: FEE_CAP_SHANNONS,
    });
    if ("refuse" in spend) {
      logger?.(`funding ${channelId} refused ${spend.refuse}`);
      await abandon();
      return refused(spend.refuse);
    }
    const prepared = await chain.signRequestTx(unsignedFundingTx, walletLock);
    request = {
      ...prepared,
      name: deps.appName,
      redirectURL: deps.redirectUrl,
      signerAddress: address,
    };
  } catch (error) {
    // Caught only to abandon the opening before the error goes on: nothing was signed.
    await abandon();
    throw error;
  }

  return {
    kind: "awaiting-signature",
    session: createSession({
      deps,
      ops,
      reseller,
      channelId,
      unsignedFundingTx,
      request,
      deadlineAtMs,
    }),
  };
}

function createSession(input: {
  readonly deps: FundFromJoyIdDeps;
  readonly ops: FundingOps;
  readonly reseller: ResellerNode;
  readonly channelId: string;
  readonly unsignedFundingTx: CkbJsonRpcTransaction;
  readonly request: SignRequest;
  readonly deadlineAtMs: number;
}): FundingSession {
  const { deps, ops, reseller, channelId, unsignedFundingTx, request } = input;
  let finished: Promise<FundOutcome> | undefined;
  let signing: Promise<FundOutcome> | undefined;
  let cancelPopup: (() => void) | undefined;

  const remainingMs = (): number => Math.max(0, input.deadlineAtMs - deps.nowMs());

  // One abandon, whatever asks for it: Cancel, a JoyID error, the deadline or a failed check.
  const abandonOnce = (): Promise<FundOutcome> => {
    finished ??= (async () => {
      clearTimeout(timer);
      cancelPopup?.();
      deps.logger?.(`funding ${channelId} abandoning`);
      return afterAbandon(await ops.abandonOpening(channelId), channelId);
    })();
    return finished;
  };

  const listeners = new Set<(update: SessionUpdate) => void>();
  const emit = (update: SessionUpdate): void => {
    for (const listener of listeners) listener(update);
  };

  const timer = setTimeout(() => {
    void abandonOnce().then((outcome) => {
      emit({ stage: "ended", outcome });
    });
  }, remainingMs());

  async function submit(witnesses: readonly string[]): Promise<FundOutcome> {
    const submitted = await ops.submitFunding({ channelId, unsignedFundingTx, witnesses });
    if ("refuse" in submitted) {
      return submitted.refuse === "FUNDING_REJECTED"
        ? { kind: "not-funded" }
        : { kind: "unconfirmed", stage: "abandon", channelId };
    }
    const ready = await ops.waitForFunding(channelId);
    // Remembered only once ready: a submitted funding tx can still be rejected, and the opening
    // then vanishes from both nodes; remembered earlier, it would stop the wallet as lost data.
    if (ready.outcome === "reached") {
      try {
        await deps.rememberChannel({
          channelId,
          peerPubkey: reseller.pubkey,
          peerAddress: reseller.address,
        });
      } catch {
        // Recovered: the node saves a ready channel it lists at its next start.
        deps.logger?.(`funding ${channelId} remember failed`);
      }
    }
    return afterReady(ready, channelId);
  }

  function onSigned(signed: unknown): Promise<FundOutcome> {
    const signedTx = deps.chain.signedTx(signed);
    const isIntact =
      signedTx !== undefined &&
      signedTx.witnesses.some((witness) => witness !== "0x") &&
      sameFundingStructure(unsignedFundingTx, signedTx);
    if (!isIntact) return abandonOnce().then(() => refused("FUND_TX_CHANGED"));
    clearTimeout(timer);
    emit({ stage: "confirming" });
    finished = submit(signedTx.witnesses);
    return finished;
  }

  return {
    channelId,
    sign() {
      if (finished !== undefined) return finished;
      if (signing !== undefined) return signing;
      const session = deps.joyId.openSigning(request, remainingMs());
      if ("refuse" in session) return Promise.resolve(refused(session.refuse));
      cancelPopup = session.cancel;
      signing = session.outcome.then((outcome) => {
        if (finished !== undefined) return finished;
        return "signed" in outcome ? onSigned(outcome.signed) : abandonOnce();
      });
      return signing;
    },
    cancel: abandonOnce,
    watch: (listener) => {
      listeners.add(listener);
    },
  };
}

// Wiring over CCC, used by the page and the development page.

const toFiberCellDep = (dep: ccc.CellDep): CellDep => ({
  out_point: { tx_hash: dep.outPoint.txHash, index: ccc.numToHex(dep.outPoint.index) },
  dep_type: dep.depType === "depGroup" ? "dep_group" : "code",
});

export function toCccTransaction(tx: CkbJsonRpcTransaction): ccc.Transaction {
  return ccc.Transaction.from({
    version: tx.version,
    cellDeps: tx.cell_deps.map((dep) => ({
      outPoint: { txHash: dep.out_point.tx_hash, index: dep.out_point.index },
      depType: dep.dep_type === "dep_group" ? "depGroup" : "code",
    })),
    headerDeps: [...tx.header_deps],
    inputs: tx.inputs.map((input) => ({
      previousOutput: {
        txHash: input.previous_output.tx_hash,
        index: input.previous_output.index,
      },
      since: input.since,
    })),
    outputs: tx.outputs.map((output) => ({
      capacity: output.capacity,
      lock: toCccScript(output.lock),
      ...(output.type === undefined || output.type === null
        ? {}
        : { type: toCccScript(output.type) }),
    })),
    outputsData: [...tx.outputs_data],
    witnesses: [...tx.witnesses],
  });
}

export function fromCccTransaction(tx: ccc.Transaction): CkbJsonRpcTransaction | undefined {
  const outputs = tx.outputs.map((output) => {
    const lock = toFiberScript(output.lock);
    const type = output.type === undefined ? null : toFiberScript(output.type);
    return lock === undefined || type === undefined
      ? undefined
      : { capacity: ccc.numToHex(output.capacity), lock, type };
  });
  if (outputs.some((output) => output === undefined)) return undefined;
  return {
    version: ccc.numToHex(tx.version),
    cell_deps: tx.cellDeps.map(toFiberCellDep),
    header_deps: tx.headerDeps,
    inputs: tx.inputs.map((input) => ({
      previous_output: {
        tx_hash: input.previousOutput.txHash,
        index: ccc.numToHex(input.previousOutput.index),
      },
      since: ccc.numToHex(input.since),
    })),
    outputs: outputs.filter((output) => output !== undefined),
    outputs_data: tx.outputsData,
    witnesses: [...tx.witnesses],
  };
}

async function requireCell(client: ccc.Client, input: ccc.CellInput): Promise<ccc.Cell> {
  const cell = await client.getCell(input.previousOutput);
  if (cell === undefined) throw new Error("a funding input cell was not found on chain");
  return cell;
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

export function createCccFundingChain(client: ccc.Client): FundingChain & SelfTransferChain {
  return {
    async buildSelfTransfer(lock) {
      const walletLock = toCccScript(lock);
      const tx = ccc.Transaction.from({ outputs: [{ lock: walletLock }], outputsData: ["0x"] });
      const added = await tx.completeInputsAll(new ccc.SignerCkbScriptReadonly(client, walletLock));
      if (added === 0) return undefined;
      // Resolved by type id, like the funding: JoyID's code cell moves on upgrade.
      await tx.addCellDepsOfKnownScripts(client, ccc.KnownScript.JoyId);
      const inShannons = await tx.getInputsCapacity(client);
      const output = tx.outputs[0];
      if (output === undefined || inShannons <= SELF_TRANSFER_FEE_SHANNONS) return undefined;
      output.capacity = inShannons - SELF_TRANSFER_FEE_SHANNONS;
      return fromCccTransaction(tx);
    },
    async inputCapacity(tx) {
      const cells = await Promise.all(
        toCccTransaction(tx).inputs.map((input) => requireCell(client, input)),
      );
      return cells.reduce((sum, cell) => sum + cell.cellOutput.capacity, 0n);
    },
    // CCC 1.23's TransactionLike rejects its own Transaction under exactOptionalPropertyTypes.
    sendTransaction: (tx) =>
      client.sendTransaction(toCccTransaction(tx) as unknown as ccc.TransactionLike),
    async transactionStatus(txHash) {
      return (await client.getTransaction(txHash))?.status;
    },
    async lockOf(address) {
      const script = toFiberScript((await ccc.Address.fromString(address, client)).script);
      if (script === undefined) throw new Error("the JoyID address has an unknown script");
      return script;
    },
    async joyIdCellDeps() {
      // JoyID's testnet code cell moves on upgrade: resolve each dep by its type id.
      const info = await client.getKnownScript(ccc.KnownScript.JoyId);
      const deps = await client.getCellDeps(
        info.cellDeps.map(({ cellDep, type }) =>
          type === undefined ? { cellDep } : { cellDep, type },
        ),
      );
      return deps.map(toFiberCellDep);
    },
    balanceShannons: (lock) => client.getBalanceSingle(toCccScript(lock)),
    async inputCells(tx) {
      const cells = await Promise.all(
        toCccTransaction(tx).inputs.map((input) => requireCell(client, input)),
      );
      return cells.map((cell) => {
        const lock = toFiberScript(cell.cellOutput.lock);
        if (lock === undefined) throw new Error("a funding input has an unknown lock");
        const isPlain = cell.cellOutput.type === undefined && cell.outputData === "0x";
        return { lock, capacityShannons: cell.cellOutput.capacity, isPlain };
      });
    },
    // The CCC copy only computes JoyID's request; what is submitted is fnn's own JSON.
    async signRequestTx(tx, lock) {
      const cccTx = toCccTransaction(tx);
      const witnessIndexes: number[] = [];
      for (const [index, input] of cccTx.inputs.entries()) {
        const cell = await requireCell(client, input);
        const cellLock = toFiberScript(cell.cellOutput.lock);
        if (cellLock !== undefined && sameScript(cellLock, lock)) witnessIndexes.push(index);
      }
      await cccTx.prepareSighashAllWitness(toCccScript(lock), 0, client);
      for (const input of cccTx.inputs) {
        input.cellOutput = undefined;
        input.outputData = undefined;
      }
      return { tx: JSON.parse(ccc.stringify(cccTx)) as SignRequest["tx"], witnessIndexes };
    },
    signedTx(signed) {
      if (!isRecord(signed) || !isRecord(signed.tx)) return undefined;
      try {
        return fromCccTransaction(ccc.Transaction.from(signed.tx));
      } catch {
        // Converted to an outcome: a reply CCC cannot read is treated as a changed transaction.
        return undefined;
      }
    },
  };
}

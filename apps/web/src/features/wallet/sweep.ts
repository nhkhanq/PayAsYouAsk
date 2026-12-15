// Sends every plain cell of the node's CKB key to an address the user names: its money on chain.
import { ccc } from "@ckb-ccc/core";
import type { PollOutcome } from "@payasyouask/core";
import {
  pollUntil,
  type Channel,
  type ChannelStateName,
  type PollState,
  type Script,
} from "@payasyouask/fiber";
import { isOpenUnlisted, type SetupRecord } from "#src/shared/node/setup-record.ts";
import { toCccScript, toFiberScript } from "#src/features/wallet/withdraw-address.ts";

export type SweepRefusalCode =
  "SWEEP_NOTHING_TO_SEND" | "SWEEP_TOO_SMALL" | "SWEEP_CHANNEL_OPENING" | "SWEEP_SETUP_OPENING";
export type SignedSweep = { readonly txHash: string; readonly signedTx: string };

export type SweepPort = {
  readonly onChainShannons: () => Promise<bigint>;
  readonly signSweep: (to: Script) => Promise<SignedSweep>;
  readonly broadcast: (signedTx: string) => Promise<unknown>;
  readonly readStatus: (txHash: string) => Promise<string | undefined>;
};

export type SweepIntervals = { readonly pollIntervalMs: number; readonly timeoutMs: number };
export type SweepOutcome = { readonly txHash: string } & PollOutcome<string | undefined>;
export type SweepResult = { readonly refuse: SweepRefusalCode } | SweepOutcome;

export type SweepOnChainInput = {
  readonly port: SweepPort;
  readonly to: Script;
  // Read fresh at click time; undefined while the node has not listed them (starting, other tab).
  readonly channels: readonly Channel[] | undefined;
  /** The voucher setup saved with the keys, read at click time. */
  readonly loadSetup: () => Promise<SetupRecord | undefined>;
  readonly intervals: SweepIntervals;
  readonly signal?: AbortSignal;
  readonly logger?: (line: string) => void;
};

// A channel being funded spends these cells: a sweep now could double-spend its funding inputs.
const OPENING_STATES: ReadonlySet<ChannelStateName> = new Set<ChannelStateName>([
  "NegotiatingFunding",
  "CollaboratingFundingTx",
  "SigningCommitment",
  "AwaitingTxSignatures",
  "AwaitingChannelReady",
]);

// In 1.23.0 TransactionLike rejects CCC's own Transaction under exactOptionalPropertyTypes; at run
// time Transaction.from returns a Transaction unchanged, so nothing is converted.
const asTransactionLike = (tx: ccc.Transaction): ccc.TransactionLike =>
  tx as unknown as ccc.TransactionLike;

export function onChainTxState(status: string | undefined): PollState {
  if (status === "committed") return "reached";
  return status === "rejected" ? "failed" : "pending";
}

export async function waitForSweep(input: {
  readonly port: Pick<SweepPort, "readStatus">;
  readonly txHash: string;
  readonly intervals: SweepIntervals;
  readonly signal?: AbortSignal;
}): Promise<SweepOutcome> {
  const { port, txHash, intervals, signal } = input;
  const outcome = await pollUntil({
    ...(signal === undefined ? {} : { signal }),
    read: () => port.readStatus(txHash),
    observe: onChainTxState,
    intervalMs: intervals.pollIntervalMs,
    timeoutMs: intervals.timeoutMs,
    // Every read error is "can't confirm yet": the transaction may be out whatever the RPC says.
    isTransientError: () => true,
  });
  return { ...outcome, txHash };
}

export async function sweepOnChain(input: SweepOnChainInput): Promise<SweepResult> {
  const { port, to, channels, logger } = input;
  const isOpening = (channel: Channel): boolean => OPENING_STATES.has(channel.state.state_name);
  if (channels === undefined || channels.some(isOpening)) {
    return { refuse: "SWEEP_CHANNEL_OPENING" };
  }
  // From the open being asked until the node lists the channel, no listing shows it opening, yet
  // the open may already be spending these cells.
  if (isOpenUnlisted(await input.loadSetup())) return { refuse: "SWEEP_SETUP_OPENING" };
  if ((await port.onChainShannons()) === 0n) return { refuse: "SWEEP_NOTHING_TO_SEND" };
  let signed: SignedSweep;
  try {
    signed = await port.signSweep(to);
  } catch (error) {
    // Converted only for too little capacity; nothing was sent, and anything else is rethrown.
    if (error instanceof ccc.ErrorTransactionInsufficientCapacity) {
      return { refuse: "SWEEP_TOO_SMALL" };
    }
    throw error;
  }
  try {
    await input.port.broadcast(signed.signedTx);
  } catch (error) {
    // Caught because the transaction may have gone out whatever the error: poll it, never resend.
    logger?.(
      `sweep ${signed.txHash} send ${error instanceof Error ? error.name : "error"}, polling`,
    );
  }
  return waitForSweep({ ...input, txHash: signed.txHash });
}

function signerOf(client: ccc.Client, ckbKey: Uint8Array): ccc.SignerCkbPrivateKey {
  return new ccc.SignerCkbPrivateKey(client, ckbKey);
}

// Every cell under the key's default lock, typed ones too: the restore check counts all of them.
export async function readOnChainShannons(client: ccc.Client, ckbKey: Uint8Array): Promise<bigint> {
  const { script } = await signerOf(client, ckbKey).getRecommendedAddressObj();
  return client.getCellsCapacity({ script, scriptType: "lock", scriptSearchMode: "exact" });
}

/** The key's default lock, as Fiber takes a close script. */
export async function onChainLockScript(client: ccc.Client, ckbKey: Uint8Array): Promise<Script> {
  const { script } = await signerOf(client, ckbKey).getRecommendedAddressObj();
  const lock = toFiberScript(script);
  if (lock === undefined)
    throw new RangeError("the key's lock has a hash type Fiber does not take");
  return lock;
}

/**
 * Signs a send of `amountShannons` from the key's plain cells to `to`, the change back to the key;
 * nothing is sent. The hash is taken after signing, which adds cell deps and witnesses.
 */
export async function signSendFromKey(
  client: ccc.Client,
  ckbKey: Uint8Array,
  to: Script,
  amountShannons: bigint,
): Promise<SignedSweep> {
  const signer = signerOf(client, ckbKey);
  const tx = ccc.Transaction.from({
    outputs: [{ lock: toCccScript(to), capacity: amountShannons }],
  });
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer);
  const signed = await signer.signTransaction(asTransactionLike(tx));
  return { txHash: signed.hash(), signedTx: ccc.hexFrom(signed.toBytes()) };
}

/** Sends a transaction already signed, as it is: never prepared or signed again. */
export function broadcastSigned(client: ccc.Client, signedTx: string): Promise<unknown> {
  return client.sendTransaction(asTransactionLike(ccc.Transaction.fromBytes(signedTx)));
}

export function onChainAddress(client: ccc.Client, ckbKey: Uint8Array): Promise<string> {
  return signerOf(client, ckbKey).getRecommendedAddress();
}

export function createCccSweepPort(client: ccc.Client, ckbKey: Uint8Array): SweepPort {
  const signer = signerOf(client, ckbKey);
  return {
    onChainShannons: () => readOnChainShannons(client, ckbKey),
    async signSweep(to) {
      const tx = ccc.Transaction.from({ outputs: [{ lock: toCccScript(to) }] });
      await tx.completeInputsAll(signer);
      await tx.completeFeeChangeToOutput(signer, 0);
      // signTransaction adds cell deps and witnesses before signing, so the hash is taken after.
      const signed = await signer.signTransaction(asTransactionLike(tx));
      return { txHash: signed.hash(), signedTx: ccc.hexFrom(signed.toBytes()) };
    },
    // client.sendTransaction, not signer.sendTransaction, which would prepare and sign again.
    broadcast: (signedTx) => broadcastSigned(client, signedTx),
    readStatus: async (txHash) => (await client.getTransaction(txHash))?.status,
  };
}

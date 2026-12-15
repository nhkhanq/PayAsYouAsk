// Moves every plain cell of the user's JoyID to one new cell of the same JoyID. A funding the node
// keeps re-sending holds its inputs (fnn held_cells.rs); once they are spent, top-ups work again.
// Nothing leaves the wallet but the network fee.
import { SHANNONS_PER_CKB } from "@payasyouask/core";
import type { CkbJsonRpcTransaction, Script } from "@payasyouask/fiber";
import {
  SIGN_DEADLINE_MS,
  type FundFromJoyIdDeps,
  type FundRefusalCode,
} from "#src/features/wallet/fund-from-joyid.ts";
import { sameScript } from "#src/features/wallet/funding-checks.ts";
import type { SignRequest } from "#src/features/wallet/joyid-popup.ts";

export const SELF_TRANSFER_FEE_SHANNONS = 100_000n;
// Below this a single JoyID cell cannot be made, and nothing is worth moving.
export const SELF_TRANSFER_MIN_SHANNONS = 100n * SHANNONS_PER_CKB;
const CONFIRM_WAIT_MS = 180_000;
const CONFIRM_POLL_MS = 3000;

export type SelfTransferChain = {
  /** Undefined when the wallet holds no plain cell. */
  readonly buildSelfTransfer: (lock: Script) => Promise<CkbJsonRpcTransaction | undefined>;
  readonly inputCapacity: (tx: CkbJsonRpcTransaction) => Promise<bigint>;
  readonly sendTransaction: (tx: CkbJsonRpcTransaction) => Promise<string>;
  readonly transactionStatus: (txHash: string) => Promise<string | undefined>;
};

export type FreeRefusalCode =
  | Extract<
      FundRefusalCode,
      "JOYID_POPUP_UNSUPPORTED" | "JOYID_POPUP_BLOCKED" | "JOYID_SUB_KEY_UNSUPPORTED"
    >
  | "FREE_NOTHING_TO_MOVE"
  | "FREE_TX_CHANGED"
  | "FREE_UNAVAILABLE";

export type FreeOutcome =
  | { readonly kind: "freed"; readonly txHash: string }
  | { readonly kind: "sent"; readonly txHash: string }
  | { readonly kind: "not-sent" }
  | { readonly kind: "refused"; readonly code: FreeRefusalCode }
  | { readonly kind: "connect-cancelled" };

export type FreePrepared =
  FreeOutcome | { readonly kind: "awaiting-signature"; readonly sign: () => Promise<FreeOutcome> };

export type FreeCoinsDeps = Pick<
  FundFromJoyIdDeps,
  "joyId" | "appName" | "redirectUrl" | "nowMs" | "logger"
> & {
  readonly chain: FundFromJoyIdDeps["chain"] & SelfTransferChain;
  readonly sleep: (ms: number) => Promise<void>;
};

const refused = (code: FreeRefusalCode): FreeOutcome => ({ kind: "refused", code });

/** The deps to free coins with, when the wallet's chain can build a self transfer. */
export function freeCoinsDepsOf(
  deps: FundFromJoyIdDeps,
  sleep: (ms: number) => Promise<void>,
): FreeCoinsDeps | undefined {
  const { chain } = deps;
  const { buildSelfTransfer, inputCapacity, sendTransaction, transactionStatus } = chain;
  if (
    buildSelfTransfer === undefined ||
    inputCapacity === undefined ||
    sendTransaction === undefined ||
    transactionStatus === undefined
  ) {
    return undefined;
  }
  return {
    joyId: deps.joyId,
    appName: deps.appName,
    redirectUrl: deps.redirectUrl,
    nowMs: deps.nowMs,
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    chain: { ...chain, buildSelfTransfer, inputCapacity, sendTransaction, transactionStatus },
    sleep,
  };
}

const outpoints = (tx: CkbJsonRpcTransaction): string =>
  tx.inputs
    .map((input) => `${input.previous_output.tx_hash}:${input.previous_output.index}`)
    .join();

/** Every output pays the wallet's own lock, and at most the fixed fee is left out. */
export async function isSelfTransfer(
  chain: SelfTransferChain,
  tx: CkbJsonRpcTransaction,
  lock: Script,
): Promise<boolean> {
  if (tx.outputs.length === 0 || !tx.outputs.every((output) => sameScript(output.lock, lock))) {
    return false;
  }
  if (tx.outputs.some((output) => output.type !== undefined && output.type !== null)) return false;
  const outShannons = tx.outputs.reduce((sum, output) => sum + BigInt(output.capacity), 0n);
  const inShannons = await chain.inputCapacity(tx);
  return outShannons <= inShannons && inShannons - outShannons <= SELF_TRANSFER_FEE_SHANNONS;
}

export async function prepareFreeCoins(deps: FreeCoinsDeps): Promise<FreePrepared> {
  const { joyId, chain } = deps;
  if (joyId.isInstalledApp()) return refused("JOYID_POPUP_UNSUPPORTED");
  const connected = await joyId.connect();
  if ("cancelled" in connected) return { kind: "connect-cancelled" };
  if ("refuse" in connected) return refused(connected.refuse);
  const { address, keyType } = connected.ok;
  if (keyType.startsWith("sub_")) return refused("JOYID_SUB_KEY_UNSUPPORTED");
  const lock = await chain.lockOf(address);
  const built = await chain.buildSelfTransfer(lock);
  if (built === undefined) return refused("FREE_NOTHING_TO_MOVE");
  const unsigned: CkbJsonRpcTransaction = built;
  const total = unsigned.outputs.reduce((sum, output) => sum + BigInt(output.capacity), 0n);
  if (total < SELF_TRANSFER_MIN_SHANNONS) return refused("FREE_NOTHING_TO_MOVE");
  if (!(await isSelfTransfer(chain, unsigned, lock))) return refused("FREE_TX_CHANGED");
  const prepared = await chain.signRequestTx(unsigned, lock);
  const request: SignRequest = {
    ...prepared,
    name: deps.appName,
    redirectURL: deps.redirectUrl,
    signerAddress: address,
  };

  async function afterSigned(signed: unknown): Promise<FreeOutcome> {
    const signedTx = chain.signedTx(signed);
    if (signedTx === undefined) return refused("FREE_TX_CHANGED");
    const isIntact =
      signedTx.witnesses.some((witness) => witness !== "0x") &&
      outpoints(signedTx) === outpoints(unsigned) &&
      (await isSelfTransfer(chain, signedTx, lock));
    if (!isIntact) return refused("FREE_TX_CHANGED");
    const txHash = await chain.sendTransaction(signedTx);
    deps.logger?.(`self transfer sent ${txHash}`);
    const deadlineMs = deps.nowMs() + CONFIRM_WAIT_MS;
    while (deps.nowMs() < deadlineMs) {
      const status = await chain.transactionStatus(txHash);
      if (status === "committed") return { kind: "freed", txHash };
      if (status === "rejected") return { kind: "not-sent" };
      await deps.sleep(CONFIRM_POLL_MS);
    }
    return { kind: "sent", txHash };
  }

  return {
    kind: "awaiting-signature",
    sign() {
      const session = joyId.openSigning(request, SIGN_DEADLINE_MS);
      if ("refuse" in session) return Promise.resolve(refused(session.refuse));
      return session.outcome.then((outcome) =>
        "signed" in outcome ? afterSigned(outcome.signed) : { kind: "not-sent" },
      );
    },
  };
}

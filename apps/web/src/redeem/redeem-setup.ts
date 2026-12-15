// Redeems a voucher into the user's own channel: the kit's transfer to the node's key, then the
// one-way channel the node opens to the reseller. Each step is saved, so a reopened app resumes.
import {
  formatVoucherCode,
  CHANGE_CELL_ALLOWANCE_SHANNONS,
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  parseVoucherCode,
  type VoucherRedeemRefusalCode,
} from "@payasyouask/core";
import {
  channelReadyState,
  pollUntil,
  type Channel,
  type KnownChannel,
  type OpenRefusalCode,
  type OpenResult,
  type Script,
  type UserChannelOps,
} from "@payasyouask/fiber";
import type { PageNodeStore } from "#src/node/indexed-db-node-store.ts";
import type { NodeStatus } from "#src/node/node-runtime.ts";
import type { ResellerNode, ResellerNodeRefusalCode } from "#src/redeem/reseller-node.ts";
import {
  isSetupInFlight,
  isSetupInProgress,
  isStoppedUnresolved,
  type SetupRecord,
} from "#src/redeem/setup-record.ts";
import type { RedeemUnavailableCode, RedeemVoucherResult } from "#src/reseller-client.ts";
import { onChainTxState } from "#src/wallet/sweep.ts";

/**
 * Kept back from the transfer as the funding transaction's change cell and fee: with 1 CKB left,
 * fnn 0.10.1 refused on testnet ("can not create change cell, left capacity=0.99999645").
 */
export const FUNDING_FEE_HEADROOM_SHANNONS = CHANGE_CELL_ALLOWANCE_SHANNONS;
// The reserve stays on the user's side and cannot be spent, so a channel needs more than it.
export const MIN_FUNDING_SHANNONS = ONE_WAY_CHANNEL_RESERVE_SHANNONS + 1n;

export type SetupStepId = "code" | "transfer" | "channel" | "ready";

export type SetupRefusalCode =
  | VoucherRedeemRefusalCode
  | RedeemUnavailableCode
  | "RESELLER_UNAVAILABLE"
  | ResellerNodeRefusalCode
  | "SETUP_IN_PROGRESS"
  | "SETUP_STOPPED_OPEN_PENDING"
  | "SETUP_STOPPED_TRANSFER_PENDING"
  | "SETUP_NODE_UNSUPPORTED"
  | "SETUP_NODE_STOPPED"
  | "SETUP_INTERRUPTED"
  | "TRANSFER_REJECTED"
  | "SETUP_FUNDS_NOT_ARRIVED"
  | "RESELLER_NODE_UNREACHABLE"
  | "CHANNEL_OPEN_FAILED"
  | "CHANNEL_OPEN_UNCONFIRMED"
  | OpenRefusalCode;

/** What the user can do after a refusal: enter a code, or try the saved step again. */
export type SetupNextAction = "form" | "retry" | "none";

export type SetupTransfer = { readonly amountShannons: bigint; readonly isRateSimulated: boolean };

export type SetupState =
  | { readonly kind: "idle" | "loading" }
  | {
      readonly kind: "working";
      readonly step: SetupStepId;
      readonly isWaitingForNode: boolean;
      /**
       * Earlier channels were closed so this voucher joins them in one new channel; until it is
       * ready, the balance is on its way to it. `carriedShannons`: what they held, when known.
       */
      readonly isMerging?: boolean;
      readonly carriedShannons?: bigint;
      readonly transfer?: SetupTransfer;
    }
  /** "We can't confirm yet": the same transaction or channel is polled again, never redone. */
  | {
      readonly kind: "unknown";
      readonly step: "transfer" | "channel";
      readonly transfer: SetupTransfer;
    }
  | {
      readonly kind: "refused";
      readonly step: SetupStepId;
      readonly code: SetupRefusalCode;
      readonly next: SetupNextAction;
      /** Whether the user may stop the saved setup and start again with a code. */
      readonly canDiscard: boolean;
      readonly transfer?: SetupTransfer;
    }
  /** The only state in which the amount is available: it is in the user's channel. */
  | {
      readonly kind: "ready";
      readonly channelId: string;
      readonly balanceShannons?: bigint;
      readonly transfer: SetupTransfer;
    };

export type ResellerPort = {
  readonly node: ResellerNode;
  readonly redeem: (input: {
    readonly code: string;
    readonly address: string;
  }) => Promise<RedeemVoucherResult>;
};

export type SetupChainPort = {
  readonly address: (ckbKey: Uint8Array) => Promise<string>;
  readonly onChainShannons: (ckbKey: Uint8Array) => Promise<bigint>;
  readonly readTxStatus: (txHash: string) => Promise<string | undefined>;
  /** The lock of the node's own key: where an earlier channel closes to before a merge. */
  readonly lockScript: (ckbKey: Uint8Array) => Promise<Script>;
};

export type SetupIntervals = {
  readonly pollIntervalMs: number;
  readonly transferTimeoutMs: number;
  readonly fundsTimeoutMs: number;
  readonly channelTimeoutMs: number;
  readonly resumeDelayMs: number;
  /**
   * How long after the node asked for a channel it may still list it. An open with no channel
   * listed is let go only after this, stopped or not; to be confirmed on testnet.
   */
  readonly openSettleMs: number;
  /**
   * How long after a transfer was saved the chain may still report it `unknown` (never seen, or
   * dropped) or not at all before a record no step is running lets it go; to be confirmed on
   * testnet.
   */
  readonly transferSettleMs: number;
};

export type RedeemSetupPorts = {
  readonly reseller: () =>
    { readonly ok: ResellerPort } | { readonly refuse: ResellerNodeRefusalCode };
  readonly node: {
    readonly getStatus: () => NodeStatus;
    readonly subscribe: (listener: () => void) => () => void;
  };
  readonly channelOps: () => ChannelOps | undefined;
  readonly rememberChannel: (channel: KnownChannel) => Promise<void>;
  readonly store: Pick<PageNodeStore, "load" | "loadSetup" | "saveSetup" | "clearSetup">;
  readonly chain: SetupChainPort;
  readonly intervals: SetupIntervals;
  readonly nowMs: () => number;
  readonly logger?: (line: string) => void;
};

export type RedeemSetup = {
  /** The same object until the next change, as `useSyncExternalStore` requires. */
  readonly getState: () => SetupState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Continues saved progress once per page; a no-op while a step runs. */
  readonly resume: () => Promise<void>;
  readonly start: (code: string) => Promise<void>;
  /** Runs the saved step again after a refusal; after a SETUP_STOPPED_* refusal, goes on with it. */
  readonly retry: () => Promise<void>;
  /**
   * Stops a setup that cannot go on, or that cannot be confirmed yet, so a code can be entered
   * again. The record is kept, marked stopped, until the node has settled its transfer and its
   * channel; going on with it never opens a second channel.
   */
  readonly discard: () => Promise<void>;
  /**
   * Ends polling and the background check until the next resume, start, retry or discard; the
   * saved progress is left as it is.
   */
  readonly stop: () => void;
};

type ReadyState = Extract<SetupState, { readonly kind: "ready" }>;

/**
 * While a merge moves the balance into a new channel, what to show for it: the balance is in no
 * ready channel then, and reads as zero. Undefined when no merge is under way.
 */
/**
 * The balance to show: while a merge moves it into a new channel it is in no ready channel, so
 * the channels read zero; what the closed channels held is shown instead, the same funds, never
 * added to a channel still listed.
 */
export function shownBalance(
  channelsShannons: bigint | undefined,
  state: SetupState,
): bigint | undefined {
  const carried = mergeView(state)?.carriedShannons;
  if (carried === undefined) return channelsShannons;
  return channelsShannons !== undefined && channelsShannons > carried ? channelsShannons : carried;
}

export function mergeView(state: SetupState): { readonly carriedShannons?: bigint } | undefined {
  if (state.kind !== "working" || state.isMerging !== true) return undefined;
  return state.carriedShannons === undefined ? {} : { carriedShannons: state.carriedShannons };
}
type ChannelOps = Pick<
  UserChannelOps,
  "openOneWayChannel" | "listChannels" | "closeChannel" | "waitForClose"
>;
type NodeCheck = "ready" | "wait" | "SETUP_NODE_UNSUPPORTED" | "SETUP_NODE_STOPPED";

const FUNDING_STATES = new Set([
  "NegotiatingFunding",
  "CollaboratingFundingTx",
  "SigningCommitment",
  "AwaitingTxSignatures",
  "AwaitingChannelReady",
]);

function nodeCheck(status: NodeStatus): NodeCheck {
  if ("unsupported" in status) return "SETUP_NODE_UNSUPPORTED";
  if ("stopped" in status) return "SETUP_NODE_STOPPED";
  return status.phase === "ready" ? "ready" : "wait";
}

function nextActionFor(step: SetupStepId, code: SetupRefusalCode): SetupNextAction {
  switch (code) {
    case "SETUP_NODE_UNSUPPORTED":
    case "SETUP_NODE_STOPPED":
      return "none";
    case "SETUP_IN_PROGRESS":
    case "SETUP_STOPPED_OPEN_PENDING":
    case "SETUP_STOPPED_TRANSFER_PENDING":
      return "retry";
    case "TRANSFER_REJECTED":
    case "OPEN_BELOW_MINIMUM":
    case "OPEN_NOT_ONE_WAY":
      return step === "code" ? "form" : "none";
    default:
      return step === "code" ? "form" : "retry";
  }
}

// Every saved setup that is stuck has a way out, except a stopped node, which a reload restarts.
function canDiscardAfter(step: SetupStepId, code: SetupRefusalCode): boolean {
  if (code === "SETUP_IN_PROGRESS") return true;
  return step !== "code" && code !== "SETUP_NODE_STOPPED" && code !== "SETUP_NODE_UNSUPPORTED";
}

function transferOf(record: SetupRecord): SetupTransfer {
  return { amountShannons: record.amountShannons, isRateSimulated: record.isRateSimulated };
}

// Going on with a stopped setup: the record counts as the user's setup again.
function withoutDiscard(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.isDiscarded;
  return copy;
}

// Once the channel is remembered with the keys, or none was listed within openSettleMs (assumed,
// not known, to mean the open did not go through), the record stops holding the keys.
function withoutOpenAsked(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.openAskedAtMs;
  return copy;
}

// A failed earlier channel's id would hide the one this open makes.
function withoutChannelId(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.channelId;
  return copy;
}

const isGone = (channel: Channel): boolean =>
  channel.state.state_name === "Closed" || channel.state.state_name === "ShuttingDown";

// This setup's channel: by id once known, else the one that is new since the open was asked.
// With no open asked yet, only a channel still being funded is taken, never an older ready one.
export function setupChannelOf(
  listed: readonly Channel[],
  record: SetupRecord,
): Channel | undefined {
  const outbound = listed.filter((channel) => !channel.is_acceptor);
  if (record.channelId !== undefined) {
    return outbound.find((channel) => channel.channel_id === record.channelId);
  }
  if (record.priorChannelIds !== undefined) {
    const prior = new Set(record.priorChannelIds);
    const added = outbound.filter((channel) => !prior.has(channel.channel_id));
    return added.find((channel) => !isGone(channel)) ?? added[0];
  }
  return outbound.find((channel) => FUNDING_STATES.has(channel.state.state_name));
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : "UNKNOWN";
}

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new DOMException("aborted", "AbortError");
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortReason(signal));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => {
      signal.removeEventListener("abort", onAbort);
    });
  });
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return untilAborted(
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    }),
    signal,
  );
}

export function createRedeemSetup(ports: RedeemSetupPorts): RedeemSetup {
  const { intervals, logger } = ports;
  const listeners = new Set<() => void>();
  let state: SetupState = { kind: "idle" };
  let running: Promise<void> | undefined;
  let controller: AbortController | undefined;
  // Work outside a run, reading only or settling a stopped setup: a run aborts it.
  let backgroundController: AbortController | undefined;
  let hasResumed = false;
  // Set by stop(): a run that ends then does not start the background check again.
  let isHalted = false;
  // A merge under way in this run: kept on every working state until the setup ends.
  let merge: { readonly carriedShannons?: bigint } | undefined;

  function setState(next: SetupState): void {
    if (next.kind !== "working" && next.kind !== "unknown") merge = undefined;
    state = next;
    for (const listener of listeners) listener();
  }

  function currentStep(): SetupStepId {
    return "step" in state ? state.step : "code";
  }

  function currentTransfer(): SetupTransfer | undefined {
    return "transfer" in state ? state.transfer : undefined;
  }

  function refuse(step: SetupStepId, code: SetupRefusalCode, transfer?: SetupTransfer): void {
    setState({
      kind: "refused",
      step,
      code,
      next: nextActionFor(step, code),
      canDiscard: canDiscardAfter(step, code),
      ...(transfer === undefined ? {} : { transfer }),
    });
  }

  function working(step: SetupStepId, isWaitingForNode: boolean, transfer?: SetupTransfer): void {
    setState({
      kind: "working",
      step,
      isWaitingForNode,
      ...(merge === undefined ? {} : { isMerging: true, ...merge }),
      ...(transfer === undefined ? {} : { transfer }),
    });
  }

  async function saveRecoverable(record: SetupRecord): Promise<void> {
    try {
      await ports.store.saveSetup(record);
    } catch (error) {
      // Recovered: the setup goes on in this page; after a reload the code is entered again, and
      // the kit answers the same transfer for the same code and address.
      logger?.(`setup not saved ${errorName(error)}`);
    }
  }

  // Resolves once the node can list and open channels; a paused tab keeps waiting, never fails.
  function nodeReady(signal: AbortSignal, onWaiting: () => void): Promise<NodeCheck> {
    // An abort that already happened never fires its listener: without this, a stopped run would
    // wait for a starting or paused node, and discard would wait with it.
    if (signal.aborted) return Promise.reject(abortReason(signal));
    const first = nodeCheck(ports.node.getStatus());
    if (first !== "wait") return Promise.resolve(first);
    onWaiting();
    return new Promise<NodeCheck>((resolve, reject) => {
      const finish = (): void => {
        unsubscribe();
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = (): void => {
        finish();
        reject(abortReason(signal));
      };
      const unsubscribe = ports.node.subscribe(() => {
        const check = nodeCheck(ports.node.getStatus());
        if (check === "wait") return;
        finish();
        resolve(check);
      });
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function waitForNode(
    step: SetupStepId,
    signal: AbortSignal,
    transfer?: SetupTransfer,
  ): Promise<boolean> {
    const check = await nodeReady(signal, () => {
      working(step, true, transfer);
    });
    if (check === "ready") return true;
    if (check !== "wait") refuse(step, check, transfer);
    return false;
  }

  async function redeemCode(code: string, signal: AbortSignal): Promise<void> {
    const reseller = ports.reseller();
    if ("refuse" in reseller) {
      refuse("code", reseller.refuse);
      return;
    }
    const check = nodeCheck(ports.node.getStatus());
    if (check !== "ready" && check !== "wait") {
      refuse("code", check);
      return;
    }
    const saved = await ports.store.loadSetup();
    if (isSetupInProgress(saved)) {
      refuse("code", "SETUP_IN_PROGRESS");
      return;
    }
    working("code", false);
    if (!(await waitForNode("code", signal))) return;
    // The keys exist once the node has started: its first start creates and saves them.
    const stored = await ports.store.load();
    if (stored === undefined) {
      refuse("code", "SETUP_NODE_STOPPED");
      return;
    }
    const address = await ports.chain.address(stored.keys.ckbKey);
    const ops = ports.channelOps();
    if (ops === undefined) {
      refuse("code", "SETUP_NODE_STOPPED");
      return;
    }
    // A stopped open is settled before the kit is asked, so a different voucher never takes its
    // channel. A stopped transfer lets the kit answer: the same code gives the same transfer.
    const existing = saved === undefined ? undefined : await settleSaved(saved, ops, signal);
    if (isStoppedUnresolved(existing) && existing?.step !== "transfer") {
      refuse("code", "SETUP_STOPPED_OPEN_PENDING");
      return;
    }
    const { pubkey } = reseller.ok.node;
    // Listed before any money moves: a channel that appears later is this setup's, never an
    // older one still being funded.
    const before = await ops.listChannels({ pubkey, include_closed: true });
    working("code", false);
    signal.throwIfAborted();
    const result = await untilAborted(reseller.ok.redeem({ code, address }), signal);
    if ("refuse" in result) {
      refuse("code", result.refuse);
      return;
    }
    if ("unavailable" in result) {
      refuse("code", result.unavailable);
      return;
    }
    // Not saved: nothing arrived, and entering the code again asks the kit about the same transfer.
    if ("unconfirmed" in result && result.isRejected) {
      refuse("code", "TRANSFER_REJECTED");
      return;
    }
    const transfer = "confirmed" in result ? result.confirmed : result.unconfirmed;
    // The same code gives the same transfer: go on with the setup saved for it, stopped or not,
    // so its channel is found again and never opened a second time.
    if (existing?.txHash === transfer.txHash) {
      const revived = withoutDiscard(existing);
      await saveRecoverable(revived);
      await continueFrom(revived, signal);
      return;
    }
    // The kit has redeemed this voucher and its money is on its way to the keys, but it is not
    // saved: the stopped transfer may still arrive, and this code gives the same transfer later.
    if (isStoppedUnresolved(existing)) {
      refuse("code", "SETUP_STOPPED_TRANSFER_PENDING");
      return;
    }
    const record: SetupRecord = {
      step: "confirmed" in result ? "channel" : "transfer",
      txHash: transfer.txHash,
      amountShannons: transfer.amountShannons,
      reserveShannons: transfer.reserveShannons,
      valueUsdCents: transfer.valueUsdCents,
      isRateSimulated: transfer.isRateSimulated,
      resellerPubkey: pubkey,
      resellerAddress: reseller.ok.node.address,
      priorChannelIds: before.map((channel) => channel.channel_id),
      startedAtMs: ports.nowMs(),
    };
    await saveRecoverable(record);
    await continueFrom(record, signal);
  }

  async function continueFrom(record: SetupRecord, signal: AbortSignal): Promise<void> {
    if (record.step === "transfer") {
      const arrived = await transferStep(record, signal);
      if (arrived !== undefined) await channelStep(arrived, signal);
    } else if (record.step === "channel") {
      await channelStep(record, signal);
    } else {
      showReady(record);
    }
  }

  async function transferStep(
    record: SetupRecord,
    signal: AbortSignal,
  ): Promise<SetupRecord | undefined> {
    const transfer = transferOf(record);
    working("transfer", false, transfer);
    for (;;) {
      const outcome = await pollUntil({
        read: () => ports.chain.readTxStatus(record.txHash),
        observe: onChainTxState,
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.transferTimeoutMs,
        signal,
        // Every read error is "can't confirm yet": the transfer may be out whatever the RPC says.
        isTransientError: () => true,
      });
      if (outcome.outcome === "reached") {
        const arrived: SetupRecord = { ...record, step: "channel" };
        await saveRecoverable(arrived);
        return arrived;
      }
      if (outcome.outcome === "failed") {
        refuse("transfer", "TRANSFER_REJECTED", transfer);
        return undefined;
      }
      setState({ kind: "unknown", step: "transfer", transfer });
      await sleep(intervals.resumeDelayMs, signal);
    }
  }

  async function channelStep(record: SetupRecord, signal: AbortSignal): Promise<void> {
    const transfer = transferOf(record);
    // Going on after a reload: earlier channels were closed, and what they held is not known.
    merge = record.mergedChannelIds === undefined ? undefined : {};
    working("channel", false, transfer);
    if (!(await waitForNode("channel", signal, transfer))) return;
    working("channel", false, transfer);
    const ops = ports.channelOps();
    if (ops === undefined) {
      refuse("channel", "SETUP_NODE_STOPPED", transfer);
      return;
    }
    const { resellerPubkey, resellerAddress } = record;
    const listed = await ops.listChannels({ pubkey: resellerPubkey, include_closed: true });
    // A second open while one exists would split the voucher or spend the same cells twice.
    const existing = setupChannelOf(listed, record);
    if (existing !== undefined && !isGone(existing)) {
      const pinned: SetupRecord = { ...record, channelId: existing.channel_id };
      if (record.channelId === undefined) await saveRecoverable(pinned);
      await pollChannel(ops, pinned, signal);
      return;
    }
    // An open already asked and not listed yet is polled for, never asked again: its window
    // decides, and only once it has passed with no channel may a new open be asked.
    if (existing === undefined && openWindowLeftMs(record) !== undefined) {
      setState({ kind: "unknown", step: "channel", transfer });
      await pollChannel(ops, record, signal);
      return;
    }
    const fundingShannons = record.amountShannons - FUNDING_FEE_HEADROOM_SHANNONS;
    if (fundingShannons < MIN_FUNDING_SHANNONS) {
      refuse("channel", "OPEN_BELOW_MINIMUM", transfer);
      return;
    }
    const stored = await ports.store.load();
    if (stored === undefined) {
      refuse("channel", "SETUP_NODE_STOPPED", transfer);
      return;
    }
    const merging = await mergeEarlier(ops, listed, record, stored.keys.ckbKey, signal);
    const funds = await pollUntil({
      read: () => ports.chain.onChainShannons(stored.keys.ckbKey),
      observe: (shannons) => (shannons >= fundingShannons ? "reached" : "pending"),
      intervalMs: intervals.pollIntervalMs,
      timeoutMs: intervals.fundsTimeoutMs,
      signal,
      // The indexer may lag the committed transfer: a read error is "not seen yet".
      isTransientError: () => true,
    });
    if (funds.outcome !== "reached") {
      refuse("channel", "SETUP_FUNDS_NOT_ARRIVED", transfer);
      return;
    }
    // A change cell left by an earlier channel is the user's and is used, so only one is ever
    // kept: a later voucher then funds its channel in full. Never more than the transfer, so
    // other funds on the key stay there, unless earlier channels were closed into this one.
    const usable = funds.lastObserved - FUNDING_FEE_HEADROOM_SHANNONS;
    const cap = merging.mergedChannelIds === undefined ? record.amountShannons : usable;
    const opened = usable > cap ? cap : usable;
    const funding = opened > fundingShannons ? opened : fundingShannons;
    // Saved before the open and never skipped: after a reload the new channel is found by it.
    const opening = withoutChannelId({
      ...merging,
      priorChannelIds: listed.map((channel) => channel.channel_id),
      openAskedAtMs: ports.nowMs(),
    });
    await ports.store.saveSetup(opening);
    signal.throwIfAborted();
    let result: OpenResult;
    try {
      result = await untilAborted(
        ops.openOneWayChannel({
          resellerPubkey,
          resellerAddress,
          fundingShannons: funding,
          minFundingShannons: MIN_FUNDING_SHANNONS,
        }),
        signal,
      );
    } catch (error) {
      // Converted to an outcome: open_channel may have gone through before a later read failed,
      // so a new channel means "can't confirm yet"; only with none is the reseller node unreachable.
      signal.throwIfAborted();
      logger?.(`open ${errorName(error)}`);
      if (await hasChannelSince(ops, opening)) {
        setState({ kind: "unknown", step: "channel", transfer });
        await pollChannel(ops, opening, signal);
        return;
      }
      refuse("channel", "RESELLER_NODE_UNREACHABLE", transfer);
      return;
    }
    if ("refuse" in result) {
      refuse("channel", result.refuse, transfer);
      return;
    }
    const seen = result.lastObserved;
    if (result.outcome === "reached" && seen !== undefined) {
      await finishReady(opening, seen);
      return;
    }
    if (result.outcome === "failed") {
      refuse("channel", "CHANNEL_OPEN_FAILED", transfer);
      return;
    }
    const tracked: SetupRecord =
      seen === undefined ? opening : { ...opening, channelId: seen.channel_id };
    if (seen !== undefined) await saveRecoverable(tracked);
    setState({ kind: "unknown", step: "channel", transfer });
    await sleep(intervals.resumeDelayMs, signal);
    await pollChannel(ops, tracked, signal);
  }

  // A voucher added while the user has a channel to this reseller: that channel is closed
  // cooperatively to the node's own key, and the new one opens with what it held and the
  // transfer, so the user keeps one channel and one deposit (Fiber 0.10.1 cannot add funds to an
  // open channel). The funds stay the user's throughout: on the key they are opened again, or
  // withdrawn by a sweep. A close not confirmed in time is left to finish, never asked again: the
  // new channel opens with what is on the key, and a later voucher takes the rest.
  async function mergeEarlier(
    ops: ChannelOps,
    listed: readonly Channel[],
    record: SetupRecord,
    ckbKey: Uint8Array,
    signal: AbortSignal,
  ): Promise<SetupRecord> {
    const asked = new Set(record.mergedChannelIds);
    const earlier = listed.filter(
      (channel) =>
        !channel.is_acceptor &&
        (channel.state.state_name === "ChannelReady" ||
          (asked.has(channel.channel_id) && channel.state.state_name === "ShuttingDown")),
    );
    if (earlier.length === 0) return record;
    const merging: SetupRecord = {
      ...record,
      mergedChannelIds: [...new Set([...asked, ...earlier.map((channel) => channel.channel_id)])],
    };
    await saveRecoverable(merging);
    const transfer = transferOf(record);
    const carriedShannons = earlier.reduce(
      (total, channel) => total + channel.local_balance + channel.offered_tlc_balance,
      0n,
    );
    merge = carriedShannons === 0n && merge !== undefined ? merge : { carriedShannons };
    working("channel", false, transfer);
    const before = await ports.chain.onChainShannons(ckbKey);
    const closeScript = await ports.chain.lockScript(ckbKey);
    let isCommitted = false;
    for (const channel of earlier) {
      const channelId = channel.channel_id;
      let outcome: Awaited<ReturnType<ChannelOps["closeChannel"]>>;
      try {
        outcome =
          channel.state.state_name === "ChannelReady"
            ? await untilAborted(ops.closeChannel({ channelId, closeScript }), signal)
            : await ops.waitForClose(channelId, { signal });
      } catch (error) {
        // Recovered: the channel stays as it is, the user's, and the new one opens beside it.
        signal.throwIfAborted();
        logger?.(`merge close ${errorName(error)}`);
        continue;
      }
      const closingTxHash =
        outcome.outcome === "reached" ? outcome.lastObserved?.shutdown_transaction_hash : undefined;
      if (closingTxHash === undefined) continue;
      const commit = await pollUntil({
        read: () => ports.chain.readTxStatus(closingTxHash),
        observe: (status) => (status === "committed" ? "reached" : "pending"),
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.channelTimeoutMs,
        signal,
        isTransientError: () => true,
      });
      if (commit.outcome === "reached") isCommitted = true;
    }
    if (isCommitted) {
      // The indexer may lag the closing transaction: wait for the key to show more than before.
      await pollUntil({
        read: () => ports.chain.onChainShannons(ckbKey),
        observe: (shannons) => (shannons > before ? "reached" : "pending"),
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.fundsTimeoutMs,
        signal,
        isTransientError: () => true,
      });
    }
    working("channel", false, transfer);
    return merging;
  }

  async function pollChannel(
    ops: ChannelOps,
    initial: SetupRecord,
    signal: AbortSignal,
  ): Promise<void> {
    let record = initial;
    const transfer = transferOf(record);
    for (;;) {
      const openLeftMs = openWindowLeftMs(record);
      if (openLeftMs !== undefined && openLeftMs <= 0) {
        // No channel listed within openSettleMs: we can't confirm the open either way. The keys
        // are let go; priorChannelIds stays, so a channel listed later is still taken over.
        await saveRecoverable(withoutOpenAsked(record));
        refuse("channel", "CHANNEL_OPEN_UNCONFIRMED", transfer);
        return;
      }
      const outcome = await pollUntil({
        read: async () =>
          setupChannelOf(
            await ops.listChannels({ pubkey: record.resellerPubkey, include_closed: true }),
            record,
          ),
        observe: channelReadyState,
        intervalMs: intervals.pollIntervalMs,
        timeoutMs:
          openLeftMs === undefined
            ? intervals.channelTimeoutMs
            : Math.min(intervals.channelTimeoutMs, openLeftMs),
        signal,
        // Once the open was asked, any read error is "can't confirm yet", never a refusal.
        isTransientError: () => true,
      });
      const seen = outcome.lastObserved;
      if (seen !== undefined && record.channelId === undefined) {
        record = { ...record, channelId: seen.channel_id };
        await saveRecoverable(record);
      }
      if (outcome.outcome === "reached" && seen !== undefined) {
        await finishReady(record, seen);
        return;
      }
      if (outcome.outcome === "failed") {
        refuse("channel", "CHANNEL_OPEN_FAILED", transfer);
        return;
      }
      setState({ kind: "unknown", step: "channel", transfer });
      await sleep(intervals.resumeDelayMs, signal);
    }
  }

  // Time left for an asked open to be listed; undefined once its channel is known.
  function openWindowLeftMs(record: SetupRecord): number | undefined {
    if (record.channelId !== undefined || record.openAskedAtMs === undefined) return undefined;
    return record.openAskedAtMs + intervals.openSettleMs - ports.nowMs();
  }

  async function finishReady(record: SetupRecord, channel: Channel): Promise<void> {
    const transfer = transferOf(record);
    if (!channel.is_one_way || channel.is_acceptor) {
      refuse("channel", "OPEN_NOT_ONE_WAY", transfer);
      return;
    }
    const channelId = channel.channel_id;
    try {
      await ports.rememberChannel({
        channelId,
        peerPubkey: record.resellerPubkey,
        peerAddress: record.resellerAddress,
      });
    } catch (error) {
      // Recovered: the node adds every listed channel to its saved keys at its next start.
      logger?.(`channel not remembered ${errorName(error)}`);
    }
    await saveRecoverable({ ...record, step: "ready", channelId });
    setState({ kind: "ready", channelId, balanceShannons: channel.local_balance, transfer });
  }

  async function hasChannelSince(ops: ChannelOps, record: SetupRecord): Promise<boolean> {
    try {
      const listed = await ops.listChannels({
        pubkey: record.resellerPubkey,
        include_closed: true,
      });
      const channel = setupChannelOf(listed, record);
      return channel !== undefined && !isGone(channel);
    } catch (error) {
      // Converted to "can't confirm yet": without a listing the open may have gone through.
      logger?.(`list after open ${errorName(error)}`);
      return true;
    }
  }

  // Settles a saved setup no step is running, stopped or not, from the chain and the node; a
  // listed channel is remembered with the keys, and none past openSettleMs lets the open go.
  // Anything not settled stays as it was.
  async function settleSaved(
    record: SetupRecord,
    ops: ChannelOps,
    signal: AbortSignal,
  ): Promise<SetupRecord | undefined> {
    if (!isSetupInFlight(record)) return record;
    if (record.step === "transfer") {
      let status: string | undefined;
      try {
        status = await ports.chain.readTxStatus(record.txHash);
      } catch (error) {
        // Converted to "can't confirm yet": the transfer may still commit, so the record stays.
        logger?.(`saved transfer not read ${errorName(error)}`);
        return record;
      }
      signal.throwIfAborted();
      // In the pool: the money is on its way. Committed money is on the key, where the keys' own
      // guards see it: a setup the user still wants moves on to its channel step, a stopped one
      // is let go. Rejected money never left.
      if (status === "pending" || status === "proposed") return record;
      const txState = onChainTxState(status);
      if (txState === "reached" && record.isDiscarded !== true) {
        const arrived: SetupRecord = { ...record, step: "channel" };
        await ports.store.saveSetup(arrived);
        return arrived;
      }
      if (
        txState === "pending" &&
        ports.nowMs() - record.startedAtMs < intervals.transferSettleMs
      ) {
        return record;
      }
      await ports.store.clearSetup();
      return undefined;
    }
    const { resellerPubkey, resellerAddress } = record;
    const listed = await ops.listChannels({ pubkey: resellerPubkey, include_closed: true });
    signal.throwIfAborted();
    const channel = setupChannelOf(listed, record);
    const askedAtMs = record.openAskedAtMs ?? 0;
    if (channel === undefined && ports.nowMs() - askedAtMs < intervals.openSettleMs) return record;
    if (channel !== undefined && !isGone(channel)) {
      await ports.rememberChannel({
        channelId: channel.channel_id,
        peerPubkey: resellerPubkey,
        peerAddress: resellerAddress,
      });
      signal.throwIfAborted();
    }
    const settled = withoutOpenAsked(
      channel === undefined ? record : { ...record, channelId: channel.channel_id },
    );
    await ports.store.saveSetup(settled);
    return settled;
  }

  function startBackground(work: (signal: AbortSignal) => Promise<void>): void {
    backgroundController?.abort();
    const background = new AbortController();
    backgroundController = background;
    void work(background.signal);
  }

  // At the end of every run: a saved setup in flight is checked until settled. A ready refresh
  // or check the run already started is left to run, so there is never a second loop.
  function backgroundAfterRun(): void {
    if (isHalted) return;
    if (backgroundController !== undefined && !backgroundController.signal.aborted) return;
    settleInBackground();
  }

  // Not part of a run, so a new code is never held up; checked again until settled.
  function settleInBackground(): void {
    startBackground(async (signal) => {
      try {
        for (;;) {
          if ((await settleRound(signal)) === "done") return;
          await sleep(intervals.resumeDelayMs, signal);
        }
      } catch {
        // Recovered: only an abort ends the loop; the next page load or code checks it again.
      }
    });
  }

  async function settleRound(signal: AbortSignal): Promise<"done" | "again"> {
    try {
      if ((await nodeReady(signal, () => undefined)) !== "ready") return "done";
      const ops = ports.channelOps();
      if (ops === undefined) return "done";
      const record = await ports.store.loadSetup();
      signal.throwIfAborted();
      if (record === undefined || !isSetupInFlight(record)) return "done";
      return isSetupInFlight(await settleSaved(record, ops, signal)) ? "again" : "done";
    } catch (error) {
      // Recovered: a failed read or write is tried again next round; an abort ends the loop.
      if (signal.aborted) throw error;
      logger?.(`saved setup not settled ${errorName(error)}`);
      return "again";
    }
  }

  // Not part of a run: reading the balance must never hold up a new code.
  function showReady(record: SetupRecord): void {
    const { channelId } = record;
    if (channelId === undefined) {
      setState({ kind: "idle" });
      return;
    }
    const shown: ReadyState = { kind: "ready", channelId, transfer: transferOf(record) };
    setState(shown);
    startBackground((signal) => refreshReady(record, channelId, shown, signal));
  }

  // Reads only, and changes the screen only while it still shows this ready state.
  async function refreshReady(
    record: SetupRecord,
    channelId: string,
    shown: ReadyState,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      if ((await nodeReady(signal, () => undefined)) !== "ready") return;
      const ops = ports.channelOps();
      if (ops === undefined) return;
      const listed = await ops.listChannels({
        pubkey: record.resellerPubkey,
        include_closed: true,
      });
      if (signal.aborted || state !== shown) return;
      const channel = listed.find((listedChannel) => listedChannel.channel_id === channelId);
      if (channel !== undefined && !isGone(channel)) {
        setState({ ...shown, balanceShannons: channel.local_balance });
        return;
      }
      // The channel was closed or withdrawn: nothing is in it, so ready is no longer true.
      setState({ kind: "idle" });
      await ports.store.clearSetup();
    } catch (error) {
      // Recovered: ready stays shown without an amount, or the page is idle; nothing was sent.
      logger?.(`ready not refreshed ${errorName(error)}`);
    }
  }

  function launch(work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    if (running !== undefined) return running;
    hasResumed = true;
    isHalted = false;
    backgroundController?.abort();
    const current = new AbortController();
    controller = current;
    const run = work(current.signal)
      .catch((error: unknown) => {
        // Converted to a state: an abort leaves the saved record as it was, and any other failure
        // can be tried again from it.
        if (current.signal.aborted) return;
        logger?.(`setup ${errorName(error)}`);
        refuse(currentStep(), "SETUP_INTERRUPTED", currentTransfer());
      })
      .finally(() => {
        if (running !== run) return;
        running = undefined;
        backgroundAfterRun();
      });
    running = run;
    return run;
  }

  function stopRun(): void {
    controller?.abort(new DOMException("setup stopped", "AbortError"));
  }

  // A stopped run ends at its next await; a new run starts only after it.
  function settledRun(): Promise<void> {
    return running ?? Promise.resolve();
  }

  function resume(): Promise<void> {
    if (running !== undefined) {
      return controller?.signal.aborted === true ? settledRun().then(resume) : running;
    }
    if (hasResumed) return Promise.resolve();
    return launch(async (signal) => {
      setState({ kind: "loading" });
      const record = await loadSaved();
      if (record === undefined || record.isDiscarded === true) {
        setState({ kind: "idle" });
        return;
      }
      await continueFrom(record, signal);
    });
  }

  async function loadSaved(): Promise<SetupRecord | undefined> {
    try {
      return await ports.store.loadSetup();
    } catch (error) {
      // Converted to "none": the form is shown, and starting reads it again and refuses on failure.
      logger?.(`setup not read ${errorName(error)}`);
      return undefined;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    resume,
    start(code) {
      if (running !== undefined) return running;
      const parsed = parseVoucherCode(code);
      if ("refuse" in parsed) {
        hasResumed = true;
        refuse("code", parsed.refuse);
        return Promise.resolve();
      }
      return launch((signal) => redeemCode(formatVoucherCode(parsed.ok), signal));
    },
    retry() {
      const isGoingOnWithStopped =
        state.kind === "refused" &&
        (state.code === "SETUP_STOPPED_OPEN_PENDING" ||
          state.code === "SETUP_STOPPED_TRANSFER_PENDING");
      return launch(async (signal) => {
        const loaded = await ports.store.loadSetup();
        // Going on with a stopped setup the user asked for: its own transfer and channel, never a
        // second open, since the channel it asked for is found first.
        const record =
          isGoingOnWithStopped && loaded !== undefined ? withoutDiscard(loaded) : loaded;
        if (record === undefined || record.isDiscarded === true) {
          setState({ kind: "idle" });
          return;
        }
        if (record !== loaded) await saveRecoverable(record);
        await continueFrom(record, signal);
      });
    },
    discard() {
      const canDiscard = state.kind === "unknown" || (state.kind === "refused" && state.canDiscard);
      if (!canDiscard) return Promise.resolve();
      stopRun();
      return settledRun().then(() =>
        launch(async () => {
          const record = await ports.store.loadSetup();
          if (record !== undefined) await ports.store.saveSetup({ ...record, isDiscarded: true });
          setState({ kind: "idle" });
        }),
      );
    },
    stop() {
      isHalted = true;
      stopRun();
      backgroundController?.abort();
      hasResumed = false;
    },
  };
}

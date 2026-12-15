import {
  CHANGE_CELL_ALLOWANCE_SHANNONS,
  ONE_WAY_CHANNEL_RESERVE_SHANNONS,
  SHANNONS_PER_CKB,
  type VoucherRedeemRefusalCode,
} from "@payasyouask/core";
import type { OpenRefusalCode, Script } from "@payasyouask/fiber";
import type { ResellerNodeRefusalCode } from "#src/shared/api/reseller-node.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import type { RedeemUnavailableCode } from "#src/shared/api/reseller-client.ts";

/**
 * Kept back from the transfer as the funding transaction's change cell and fee: with 1 CKB left,
 * fnn 0.10.1 refused on testnet ("can not create change cell, left capacity=0.99999645").
 */
export const FUNDING_FEE_HEADROOM_SHANNONS = CHANGE_CELL_ALLOWANCE_SHANNONS;
// The reserve stays on the user's side and cannot be spent, so a channel needs more than it.
export const MIN_FUNDING_SHANNONS = ONE_WAY_CHANNEL_RESERVE_SHANNONS + 1n;
/** Less than this left in the channel, and withdrawing everything is the better choice. */
export const MIN_LEFT_IN_CHANNEL_SHANNONS = 10n * SHANNONS_PER_CKB;
// Kept for the closing and sending fees when checking that the rest can open a channel again.
export const WITHDRAWAL_FEE_ALLOWANCE_SHANNONS = SHANNONS_PER_CKB;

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
  | WithdrawPartRefusalCode
  | OpenRefusalCode;

export type WithdrawPartRefusalCode =
  /** A redemption is under way, or a channel is still opening with the key's money. */
  | "WITHDRAW_BUSY"
  | "WITHDRAW_NO_CHANNEL"
  | "WITHDRAW_PAYMENT_IN_FLIGHT"
  /** Less than a cell at the address can hold. */
  | "WITHDRAW_PART_TOO_SMALL"
  /** Too little would be left to open the channel again: withdraw everything instead. */
  | "WITHDRAW_PART_TOO_LARGE"
  /** The chain rejected the send: nothing went out, and trying again signs it again. */
  | "WITHDRAW_SEND_REJECTED";

/**
 * A withdrawal of part of the channel, shown in place of a redemption. `closing`: the channel is
 * closing to the node's key; `sending`: the amount is on its way; `opening`: the rest goes back
 * into a channel.
 */
export type WithdrawalView = {
  readonly amountShannons: bigint;
  readonly address: string;
  readonly phase: "closing" | "sending" | "opening";
  readonly sendTxHash?: string;
};

export type WithdrawPartInput = {
  readonly amountShannons: bigint;
  readonly to: Script;
  readonly address: string;
};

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
      readonly withdrawal?: WithdrawalView;
    }
  /** "We can't confirm yet": the same transaction or channel is polled again, never redone. */
  | {
      readonly kind: "unknown";
      readonly step: "transfer" | "channel";
      readonly transfer: SetupTransfer;
      readonly withdrawal?: WithdrawalView;
    }
  | {
      readonly kind: "refused";
      readonly step: SetupStepId;
      readonly code: SetupRefusalCode;
      readonly next: SetupNextAction;
      /** Whether the user may stop the saved setup and start again with a code. */
      readonly canDiscard: boolean;
      readonly transfer?: SetupTransfer;
      readonly withdrawal?: WithdrawalView;
    }
  /** The only state in which the amount is available: it is in the user's channel. */
  | {
      readonly kind: "ready";
      readonly channelId: string;
      readonly balanceShannons?: bigint;
      readonly transfer: SetupTransfer;
      readonly withdrawal?: WithdrawalView;
    };

export type ReadyState = Extract<SetupState, { readonly kind: "ready" }>;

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

/** The withdrawal of part of the channel a state shows, if any. */
export function withdrawalOf(state: SetupState): WithdrawalView | undefined {
  return "withdrawal" in state ? state.withdrawal : undefined;
}

export function mergeView(state: SetupState): { readonly carriedShannons?: bigint } | undefined {
  if (state.kind !== "working" || state.isMerging !== true) return undefined;
  return state.carriedShannons === undefined ? {} : { carriedShannons: state.carriedShannons };
}

export function nextActionFor(step: SetupStepId, code: SetupRefusalCode): SetupNextAction {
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
export function canDiscardAfter(step: SetupStepId, code: SetupRefusalCode): boolean {
  if (code === "SETUP_IN_PROGRESS") return true;
  return step !== "code" && code !== "SETUP_NODE_STOPPED" && code !== "SETUP_NODE_UNSUPPORTED";
}

export function withdrawalViewOf(record: SetupRecord): WithdrawalView | undefined {
  const { withdrawal } = record;
  if (withdrawal === undefined) return undefined;
  const isOpening =
    record.step === "ready" || record.openAskedAtMs !== undefined || record.channelId !== undefined;
  const phase = isOpening ? "opening" : withdrawal.sendTxHash === undefined ? "closing" : "sending";
  return {
    amountShannons: withdrawal.amountShannons,
    address: withdrawal.address,
    phase,
    ...(withdrawal.sendTxHash === undefined ? {} : { sendTxHash: withdrawal.sendTxHash }),
  };
}

export function withWithdrawal(next: SetupState, view: WithdrawalView | undefined): SetupState {
  if (view === undefined) return next;
  switch (next.kind) {
    case "idle":
    case "loading":
      return next;
    default:
      return { ...next, withdrawal: view };
  }
}

export function transferOf(record: SetupRecord): SetupTransfer {
  return { amountShannons: record.amountShannons, isRateSimulated: record.isRateSimulated };
}

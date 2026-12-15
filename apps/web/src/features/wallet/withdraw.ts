// Withdraw: a cooperative close of the user's channel to the address the user names.
import type { PollOutcome } from "@payasyouask/core";
import type { Channel, NodeSnapshot, Script, UserChannelOps } from "@payasyouask/fiber";

export type WithdrawRefusalCode = "WITHDRAW_NO_CHANNEL" | "WITHDRAW_PAYMENT_IN_FLIGHT";
export type WithdrawalResult =
  | { readonly outcome: "reached"; readonly channelId: string; readonly closingTxHash: string }
  | { readonly outcome: "failed" | "timeout"; readonly channelId: string };

export type WithdrawChannelInput = {
  readonly ops: Pick<UserChannelOps, "closeChannel" | "listChannels">;
  readonly snapshot: NodeSnapshot;
  readonly closeScript: Script;
};

export function channelsToWithdraw(channels: readonly Channel[]): readonly Channel[] {
  return channels.filter(
    (channel) => channel.state.state_name === "ChannelReady" && !channel.is_acceptor,
  );
}

// Without the closing transaction's hash the payment to the address cannot be shown: not yet.
export function describeWithdrawal(
  outcome: PollOutcome<Channel | undefined>,
  channelId: string,
): WithdrawalResult {
  const closingTxHash = outcome.lastObserved?.shutdown_transaction_hash;
  if (outcome.outcome !== "reached") return { outcome: outcome.outcome, channelId };
  return closingTxHash === undefined
    ? { outcome: "timeout", channelId }
    : { outcome: "reached", channelId, closingTxHash };
}

function isPaymentInFlight(snapshot: NodeSnapshot): boolean {
  const state = "phase" in snapshot ? snapshot.payment?.state : undefined;
  return state === "confirming" || state === "not-confirmed";
}

function latest(channels: readonly Channel[]): Channel | undefined {
  return channels.reduce<Channel | undefined>(
    (newest, channel) =>
      newest === undefined || channel.created_at > newest.created_at ? channel : newest,
    undefined,
  );
}

// The channels are read at click time: the node's snapshot lists them only once, at start.
export async function withdrawChannel(
  input: WithdrawChannelInput,
): Promise<{ readonly refuse: WithdrawRefusalCode } | WithdrawalResult> {
  const { ops, snapshot, closeScript } = input;
  if (isPaymentInFlight(snapshot)) return { refuse: "WITHDRAW_PAYMENT_IN_FLIGHT" };
  const channel = latest(channelsToWithdraw(await ops.listChannels({ include_closed: true })));
  if (channel === undefined) return { refuse: "WITHDRAW_NO_CHANNEL" };
  const { channel_id: channelId } = channel;
  return describeWithdrawal(await ops.closeChannel({ channelId, closeScript }), channelId);
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("the wait was aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

// Polled again after a pause, never closed a second time; a Closed listing without its
// transaction hash returns at once, so without the pause the page would poll in a tight loop.
export async function resumeWithdrawal(input: {
  readonly ops: Pick<UserChannelOps, "waitForClose">;
  readonly channelId: string;
  readonly delayMs: number;
  readonly signal?: AbortSignal;
}): Promise<WithdrawalResult> {
  const { ops, channelId, delayMs, signal } = input;
  await pause(delayMs, signal);
  const options = signal === undefined ? {} : { signal };
  return describeWithdrawal(await ops.waitForClose(channelId, options), channelId);
}

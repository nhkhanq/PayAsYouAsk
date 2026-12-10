import type { PollState } from "#src/poll-until.ts";
import type { Channel, ChannelStateName, CkbInvoiceStatus, PaymentStatus } from "#src/rpc-types.ts";

const INVOICE_PAID: Readonly<Record<CkbInvoiceStatus, PollState>> = {
  Open: "pending",
  Received: "pending",
  Paid: "reached",
  Cancelled: "failed",
  Expired: "failed",
};

// Once Received, a hold outlives the invoice's expiry; only an Open invoice turns Expired.
const INVOICE_HELD: Readonly<Record<CkbInvoiceStatus, PollState>> = {
  Open: "pending",
  Received: "reached",
  Paid: "reached",
  Cancelled: "failed",
  Expired: "failed",
};

const PAYMENT_SETTLED: Readonly<Record<PaymentStatus, PollState>> = {
  Created: "pending",
  Inflight: "pending",
  Success: "reached",
  Failed: "failed",
};

// Stale needs an audit with the peer (README:1385); a return to ChannelReady is undocumented.
const CHANNEL_READY: Readonly<Record<ChannelStateName, PollState>> = {
  NegotiatingFunding: "pending",
  CollaboratingFundingTx: "pending",
  SigningCommitment: "pending",
  AwaitingTxSignatures: "pending",
  AwaitingChannelReady: "pending",
  ChannelReady: "reached",
  ShuttingDown: "failed",
  Closed: "failed",
  Stale: "pending",
};

export function invoicePaidState(status: CkbInvoiceStatus): PollState {
  return INVOICE_PAID[status];
}

export function invoiceHeldState(status: CkbInvoiceStatus): PollState {
  return INVOICE_HELD[status];
}

export function paymentSettledState(status: PaymentStatus): PollState {
  return PAYMENT_SETTLED[status];
}

export function channelReadyState(channel: Channel | undefined): PollState {
  return channel === undefined ? "pending" : CHANNEL_READY[channel.state.state_name];
}

// A close has no failure state: anything short of Closed, or a vanished channel, is "not yet".
export function channelClosedState(channel: Channel | undefined): PollState {
  return channel?.state.state_name === "Closed" ? "reached" : "pending";
}

// Closed flags: channel-lifecycle.mdx:113-120. Only COOPERATIVE paid the close_script.
export function channelWithdrawnState(channel: Channel | undefined): PollState {
  if (channel?.state.state_name !== "Closed") return "pending";
  return channel.state.state_flags.includes("COOPERATIVE") ? "reached" : "failed";
}

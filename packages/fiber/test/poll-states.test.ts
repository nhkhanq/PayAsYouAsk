import { describe, expect, it } from "vitest";
import {
  channelAbandonedState,
  channelClosedState,
  channelReadyState,
  channelWithdrawnState,
  invoiceHeldState,
  invoicePaidState,
  paymentSettledState,
} from "#src/poll-states.ts";
import {
  CHANNEL_STATE_NAMES,
  CKB_INVOICE_STATUSES,
  PAYMENT_STATUSES,
  type Channel,
  type ChannelStateName,
} from "#src/rpc-types.ts";

function channelIn(stateName: ChannelStateName, stateFlags: readonly string[] = []): Channel {
  return {
    channel_id: "0x01",
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: "0x02",
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: stateFlags },
    local_balance: 0n,
    offered_tlc_balance: 0n,
    remote_balance: 0n,
    received_tlc_balance: 0n,
    pending_tlcs: [],
    latest_commitment_transaction_hash: undefined,
    created_at: 0n,
    enabled: true,
    tlc_expiry_delta: 0n,
    tlc_fee_proportional_millionths: 0n,
    shutdown_transaction_hash: undefined,
    failure_detail: undefined,
  };
}

describe("invoicePaidState", () => {
  it("maps every invoice status", () => {
    expect(Object.fromEntries(CKB_INVOICE_STATUSES.map((s) => [s, invoicePaidState(s)]))).toEqual({
      Open: "pending",
      Cancelled: "failed",
      Expired: "failed",
      Received: "pending",
      Paid: "reached",
    });
  });

  it("does not count a received invoice as paid", () => {
    expect(invoicePaidState("Received")).toBe("pending");
  });
});

describe("invoiceHeldState", () => {
  it("maps every invoice status", () => {
    expect(Object.fromEntries(CKB_INVOICE_STATUSES.map((s) => [s, invoiceHeldState(s)]))).toEqual({
      Open: "pending",
      Cancelled: "failed",
      Expired: "failed",
      Received: "reached",
      Paid: "reached",
    });
  });
});

describe("paymentSettledState", () => {
  it("maps every payment status", () => {
    expect(Object.fromEntries(PAYMENT_STATUSES.map((s) => [s, paymentSettledState(s)]))).toEqual({
      Created: "pending",
      Inflight: "pending",
      Success: "reached",
      Failed: "failed",
    });
  });
});

describe("channelReadyState", () => {
  it("maps every channel state", () => {
    expect(
      Object.fromEntries(CHANNEL_STATE_NAMES.map((s) => [s, channelReadyState(channelIn(s))])),
    ).toEqual({
      NegotiatingFunding: "pending",
      CollaboratingFundingTx: "pending",
      SigningCommitment: "pending",
      AwaitingTxSignatures: "pending",
      AwaitingChannelReady: "pending",
      ChannelReady: "reached",
      ShuttingDown: "failed",
      Closed: "failed",
      Stale: "pending",
    });
  });

  it("keeps waiting while the channel is not listed yet", () => {
    expect(channelReadyState(undefined)).toBe("pending");
  });
});

describe("channelClosedState", () => {
  it("reaches only Closed and never fails", () => {
    expect(
      Object.fromEntries(CHANNEL_STATE_NAMES.map((s) => [s, channelClosedState(channelIn(s))])),
    ).toEqual({
      NegotiatingFunding: "pending",
      CollaboratingFundingTx: "pending",
      SigningCommitment: "pending",
      AwaitingTxSignatures: "pending",
      AwaitingChannelReady: "pending",
      ChannelReady: "pending",
      ShuttingDown: "pending",
      Closed: "reached",
      Stale: "pending",
    });
  });

  it("keeps waiting when the channel is not listed", () => {
    expect(channelClosedState(undefined)).toBe("pending");
  });
});

describe("channelWithdrawnState", () => {
  it("reaches a cooperative close only", () => {
    expect(channelWithdrawnState(channelIn("Closed", ["COOPERATIVE"]))).toBe("reached");
  });

  it.each([
    [["UNCOOPERATIVE_REMOTE", "WAITING_ONCHAIN_SETTLEMENT"]],
    [["UNCOOPERATIVE_LOCAL"]],
    [["ABANDONED"]],
    [["FUNDING_ABORTED"]],
    [[]],
  ])("fails a close with flags %j, as the balance did not go to the address", (flags) => {
    expect(channelWithdrawnState(channelIn("Closed", flags))).toBe("failed");
  });

  it.each(["ShuttingDown", "ChannelReady", "Stale"] as const)("keeps waiting on %s", (name) => {
    expect(channelWithdrawnState(channelIn(name))).toBe("pending");
  });

  it("keeps waiting when the channel is not listed", () => {
    expect(channelWithdrawnState(undefined)).toBe("pending");
  });
});

describe("channelAbandonedState", () => {
  it("reaches Closed, fails once funded, and waits while still opening", () => {
    expect(
      Object.fromEntries(CHANNEL_STATE_NAMES.map((s) => [s, channelAbandonedState(channelIn(s))])),
    ).toEqual({
      NegotiatingFunding: "pending",
      CollaboratingFundingTx: "pending",
      SigningCommitment: "pending",
      AwaitingTxSignatures: "pending",
      AwaitingChannelReady: "failed",
      ChannelReady: "failed",
      ShuttingDown: "failed",
      Closed: "reached",
      Stale: "pending",
    });
  });

  it("reaches when the channel is no longer listed", () => {
    expect(channelAbandonedState(undefined)).toBe("reached");
  });
});

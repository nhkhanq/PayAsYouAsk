import type { Channel, ChannelStateName } from "@payasyouask/fiber";

export type ChannelKind = "user" | "service" | "other";

/** Counts and sums only: no counterparty pubkey, channel id or outpoint leaves this module. */
export type ChannelSummary = {
  readonly userChannelsOpenCount: number;
  readonly userChannelsPendingCount: number;
  readonly userChannelsClosingCount: number;
  /** The kit's side of open and closing user channels; it reaches layer 1 only once a channel is closed. */
  readonly takingsLockedShannons: bigint;
  readonly serviceChannelsReadyCount: number;
  /** Opening, closing or stale; closed ones are not counted. */
  readonly serviceChannelsNotReadyCount: number;
  /** Payments in flight on ready channels to the service. */
  readonly serviceInFlightCount: number;
  /** `local_balance` as fnn reports it; whether it includes the channel reserve is not verified. */
  readonly floatShannons: bigint;
  readonly staleChannelsCount: number;
};

export const OPENING_STATES: ReadonlySet<ChannelStateName> = new Set([
  "NegotiatingFunding",
  "CollaboratingFundingTx",
  "SigningCommitment",
  "AwaitingTxSignatures",
  "AwaitingChannelReady",
]);

export const normalizePubkey = (pubkey: string): string => pubkey.replace(/^0x/i, "").toLowerCase();

// A user channel is a private one the user's node opened, one-way or (if users must fall back to
// it) two-way, so it is told by who opened it and that it is private, not by `is_one_way`. A
// public channel another node opened is not a user's: one-way channels are always private.
export function classifyChannel(channel: Channel, servicePubkey: string): ChannelKind {
  if (channel.funding_udt_type_script !== undefined) return "other";
  if (channel.pubkey === normalizePubkey(servicePubkey)) return "service";
  return channel.is_acceptor && !channel.is_public ? "user" : "other";
}

export function summarizeChannels(
  channels: readonly Channel[],
  servicePubkey: string,
): ChannelSummary {
  let userChannelsOpenCount = 0;
  let userChannelsPendingCount = 0;
  let userChannelsClosingCount = 0;
  let takingsLockedShannons = 0n;
  let serviceChannelsReadyCount = 0;
  let serviceChannelsNotReadyCount = 0;
  let serviceInFlightCount = 0;
  let floatShannons = 0n;
  let staleChannelsCount = 0;
  for (const channel of channels) {
    const kind = classifyChannel(channel, servicePubkey);
    const state = channel.state.state_name;
    if (kind === "other") continue;
    if (state === "Stale") staleChannelsCount += 1;
    if (kind === "service") {
      if (state === "ChannelReady") {
        serviceChannelsReadyCount += 1;
        floatShannons += channel.local_balance;
        serviceInFlightCount += channel.pending_tlcs.length;
      } else if (state !== "Closed") {
        serviceChannelsNotReadyCount += 1;
      }
    } else if (state === "ChannelReady") {
      userChannelsOpenCount += 1;
      takingsLockedShannons += channel.local_balance;
    } else if (OPENING_STATES.has(state)) {
      userChannelsPendingCount += 1;
    } else if (state === "ShuttingDown") {
      // Still the kit's until the close reaches layer 1.
      userChannelsClosingCount += 1;
      takingsLockedShannons += channel.local_balance;
    }
  }
  return {
    userChannelsOpenCount,
    userChannelsPendingCount,
    userChannelsClosingCount,
    takingsLockedShannons,
    serviceChannelsReadyCount,
    serviceChannelsNotReadyCount,
    serviceInFlightCount,
    floatShannons,
    staleChannelsCount,
  };
}

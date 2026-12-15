import { SHANNONS_PER_CKB } from "@payasyouask/core";
import type { Channel, Script } from "@payasyouask/fiber";
import type { SetupRecord, SetupWithdrawal } from "#src/shared/node/setup-record.ts";

export const OUT_POINT_TX_HASH_LENGTH = 66;

const FUNDING_STATES = new Set([
  "NegotiatingFunding",
  "CollaboratingFundingTx",
  "SigningCommitment",
  "AwaitingTxSignatures",
  "AwaitingChannelReady",
]);

/** What a cell at this lock needs: capacity, code hash, hash type and args, in shannons. */
export function minimumCellShannons(lock: Script): bigint {
  const argsBytes = BigInt((lock.args.length - 2) / 2);
  return (8n + 32n + 1n + argsBytes) * SHANNONS_PER_CKB;
}

// A rejected send never went out: without it, trying again signs a new one.
export function withoutSend(withdrawal: SetupWithdrawal): SetupWithdrawal {
  const { amountShannons, to, address } = withdrawal;
  return { amountShannons, to, address };
}

// Going on with a stopped setup: the record counts as the user's setup again.
export function withoutDiscard(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.isDiscarded;
  return copy;
}

// Once the channel is remembered with the keys, or none was listed within openSettleMs (assumed,
// not known, to mean the open did not go through), the record stops holding the keys.
export function withoutOpenAsked(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.openAskedAtMs;
  return copy;
}

// A failed earlier channel's id would hide the one this open makes.
export function withoutChannelId(record: SetupRecord): SetupRecord {
  const copy: { -readonly [K in keyof SetupRecord]: SetupRecord[K] } = { ...record };
  delete copy.channelId;
  return copy;
}

export const isGone = (channel: Channel): boolean =>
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

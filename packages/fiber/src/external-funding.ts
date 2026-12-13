// A channel funded from the user's own wallet: fnn builds the funding transaction, the wallet
// signs it, and every way out before the submit abandons the opening (external-funding.md).
import type { PollOutcome } from "@payasyouask/core";
import type { FiberRpcClient } from "#src/fiber-rpc-client.ts";
import { channelAbandonedState, channelReadyState, PRE_FUNDING_STATES } from "#src/poll-states.ts";
import { pollUntil } from "#src/poll-until.ts";
import { FiberRpcError, isOutcomeUnknown } from "#src/rpc-error.ts";
import type { CellDep, Channel, CkbJsonRpcTransaction, Script } from "#src/rpc-types.ts";
import type { UserChannelIntervals, UserChannelLogger } from "#src/user-channel.ts";

const OPEN_ATTEMPTS = 3;
// A browser node's peer link over wss can take seconds to finish its Init after connect_peer.
const PEER_NOT_READY_ATTEMPTS = 15;
const PEER_NOT_READY =
  /feature not found|waiting for peer to send Init|peer not found|not connected/i;
const EMPTY_WITNESS = "0x";

export type ExternalFundingInput = {
  readonly peerPubkey: string;
  readonly peerAddress: string;
  readonly fundingShannons: bigint;
  readonly minFundingShannons: bigint;
  readonly walletLock: Script;
  readonly walletCellDeps: readonly CellDep[];
  readonly fundingFeeRate?: bigint;
};

export type ExternalOpening = {
  readonly channelId: string;
  readonly unsignedFundingTx: CkbJsonRpcTransaction;
};

export type ExternalOpenResult =
  { readonly refuse: "OPEN_BELOW_MINIMUM" } | { readonly opened: ExternalOpening };

export type SubmitFundingInput = ExternalOpening & { readonly witnesses: readonly string[] };

export type FundingRefusalCode = "FUNDING_WITNESSES_MISSING" | "FUNDING_REJECTED";

/** `submitted` may still be unconfirmed (a lost reply): poll it, never submit again. */
export type SubmitFundingResult =
  | { readonly refuse: FundingRefusalCode }
  | { readonly submitted: { readonly fundingTxHash: string | undefined } };

export type FundingPollOptions = { readonly signal?: AbortSignal };

export type ExternalFundingOps = {
  readonly openForExternalFunding: (input: ExternalFundingInput) => Promise<ExternalOpenResult>;
  readonly submitFunding: (input: SubmitFundingInput) => Promise<SubmitFundingResult>;
  readonly waitForFunding: (
    channelId: string,
    options?: FundingPollOptions,
  ) => Promise<PollOutcome<Channel | undefined>>;
  readonly abandonOpening: (channelId: string) => Promise<PollOutcome<Channel | undefined>>;
};

export type ExternalFundingOptions = {
  readonly client: FiberRpcClient;
  readonly intervals: UserChannelIntervals;
  readonly logger?: UserChannelLogger;
};

const isRpcRefusal = (error: unknown): boolean =>
  error instanceof FiberRpcError && error.code === "RPC_ERROR";

const isPeerNotReady = (error: unknown): boolean =>
  error instanceof FiberRpcError && PEER_NOT_READY.test(error.message);

// An RPC_ERROR reply is a refusal: nothing was opened. Just after connect_peer the peer may lag.
export async function retryOnRefusal<T>(
  run: () => Promise<T>,
  options: {
    readonly intervalMs: number;
    readonly onRetry?: (attempt: number, reason: string) => void;
  },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (!isRpcRefusal(error)) throw error;
      const limit = isPeerNotReady(error) ? PEER_NOT_READY_ATTEMPTS : OPEN_ATTEMPTS;
      if (attempt >= limit) throw error;
      options.onRetry?.(attempt, error instanceof Error ? error.message : "refused");
      await new Promise((resolve) => setTimeout(resolve, options.intervalMs));
    }
  }
}

// Voucher channels are one-way, and channels the reseller opened are the acceptor's: left alone.
const isStaleOpening = (channel: Channel, peerPubkey: string): boolean =>
  channel.pubkey === peerPubkey &&
  !channel.is_one_way &&
  !channel.is_acceptor &&
  PRE_FUNDING_STATES.has(channel.state.state_name);

export function createExternalFundingOps(options: ExternalFundingOptions): ExternalFundingOps {
  const { client, intervals, logger } = options;

  const findChannel = async (channelId: string): Promise<Channel | undefined> =>
    (await client.listChannels({ include_closed: true })).find(
      (channel) => channel.channel_id === channelId,
    );

  async function abandonStaleOpenings(peerPubkey: string): Promise<void> {
    const pending = await client.listChannels({ pubkey: peerPubkey, only_pending: true });
    for (const channel of pending.filter((channel) => isStaleOpening(channel, peerPubkey))) {
      try {
        await client.abandonChannel(channel.channel_id);
        logger?.(`abandon_channel ${channel.channel_id} stale opening`);
      } catch (error) {
        // Recovered: a refused abandon means the opening already ended; the open goes on.
        if (!isRpcRefusal(error)) throw error;
        logger?.(`abandon_channel ${channel.channel_id} refused`);
      }
    }
  }

  return {
    async openForExternalFunding(input) {
      if (input.fundingShannons < input.minFundingShannons) return { refuse: "OPEN_BELOW_MINIMUM" };
      const { peerPubkey, walletLock, fundingFeeRate } = input;
      await abandonStaleOpenings(peerPubkey);
      await client.connectPeer({ address: input.peerAddress });
      const opened = await retryOnRefusal(
        () =>
          client.openChannelWithExternalFunding({
            pubkey: peerPubkey,
            funding_amount: input.fundingShannons,
            public: false,
            shutdown_script: walletLock,
            funding_lock_script: walletLock,
            funding_lock_script_cell_deps: input.walletCellDeps,
            ...(fundingFeeRate === undefined ? {} : { funding_fee_rate: fundingFeeRate }),
          }),
        {
          intervalMs: intervals.pollIntervalMs,
          onRetry: (attempt, reason) =>
            logger?.(
              `open_channel_with_external_funding refused (${reason}), retry ${String(attempt)}`,
            ),
        },
      );
      logger?.(`open_channel_with_external_funding ${opened.channel_id}`);
      return {
        opened: { channelId: opened.channel_id, unsignedFundingTx: opened.unsigned_funding_tx },
      };
    },

    async submitFunding(input) {
      const { channelId, unsignedFundingTx, witnesses } = input;
      if (witnesses.every((witness) => witness === EMPTY_WITNESS)) {
        return { refuse: "FUNDING_WITNESSES_MISSING" };
      }
      let fundingTxHash: string | undefined;
      try {
        const submitted = await client.submitSignedFundingTx({
          channel_id: channelId,
          signed_funding_tx: { ...unsignedFundingTx, witnesses },
        });
        fundingTxHash = submitted.funding_tx_hash;
        logger?.(`submit_signed_funding_tx ${channelId} ${fundingTxHash}`);
      } catch (error) {
        // Caught to decide: a lost reply may have funded; a refusal with the opening gone did not.
        if (!isOutcomeUnknown(error) && !isRpcRefusal(error)) throw error;
        const isGone =
          isRpcRefusal(error) &&
          (await findChannel(channelId).then(
            (channel) => channelAbandonedState(channel) === "reached",
            () => false,
          ));
        if (isGone) return { refuse: "FUNDING_REJECTED" };
        logger?.(`submit_signed_funding_tx ${channelId} unconfirmed`);
      }
      return { submitted: { fundingTxHash } };
    },

    async waitForFunding(channelId, pollOptions = {}) {
      const { signal } = pollOptions;
      const outcome = await pollUntil({
        ...(signal === undefined ? {} : { signal }),
        read: () => findChannel(channelId),
        observe: channelReadyState,
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.openTimeoutMs,
        // After a submit, any read error is "can't confirm yet": the funding may be on its way.
        isTransientError: () => true,
      });
      logger?.(`channel ${channelId} funding ${outcome.outcome}`);
      return outcome;
    },

    async abandonOpening(channelId) {
      try {
        await client.abandonChannel(channelId);
      } catch (error) {
        // Converted to a read: whether the opening is gone is decided by listing it.
        if (!(error instanceof FiberRpcError)) throw error;
        logger?.(`abandon_channel ${channelId} ${error.code}, checking`);
      }
      const outcome = await pollUntil({
        read: () => findChannel(channelId),
        observe: channelAbandonedState,
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.closeTimeoutMs,
        isTransientError: () => true,
      });
      logger?.(`channel ${channelId} abandon ${outcome.outcome}`);
      return outcome;
    },
  };
}

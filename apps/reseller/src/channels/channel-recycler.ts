import {
  channelWithdrawnState,
  FiberRpcError,
  isOutcomeUnknown,
  pollUntil,
  type Channel,
  type FiberRpcClient,
} from "@payasyouask/fiber";
import {
  classifyChannel,
  OPENING_STATES,
  summarizeChannels,
} from "#src/channels/channel-summary.ts";
import { isFloatLow, type NodeReadStatus, type Schedule } from "#src/channels/channel-monitor.ts";
import type { Logger } from "#src/logging/logger.ts";

export type RecyclePolicy = {
  readonly servicePubkey: string;
  /** A user balance below this buys no use; such a channel closes once idle. */
  readonly dustBelowShannons: bigint;
  readonly idleAfterMs: number;
  readonly minOutboundShannons: bigint;
  /** Without it, the kit never opens a channel to the service. */
  readonly refillFundingShannons?: bigint;
};

export type CloseReason = "spent" | "idle";
export type CloseRefusalCode =
  | "RECYCLE_NOT_USER_CHANNEL"
  | "RECYCLE_NOT_READY"
  | "RECYCLE_PAYMENT_IN_FLIGHT"
  | "RECYCLE_USER_BALANCE_SPENDABLE"
  | "RECYCLE_NOT_IDLE";
export type CloseDecision = { readonly close: CloseReason } | { readonly refuse: CloseRefusalCode };

/** `closing`: we can't confirm yet. `closedNotCooperative`: closed, but not by our request. */
export type CloseOutcome = "closed" | "closing" | "closedNotCooperative" | "refusedByNode";

/** `feeRateUnknown`: no ready channel to the service to copy the commission from. */
export type RefillResult =
  | "notNeeded"
  | "off"
  | "opening"
  | "coolingDown"
  | "feeRateUnknown"
  | "requested"
  | "unconfirmed"
  | "refusedByNode";

export type RecycleReport = {
  readonly node: NodeReadStatus;
  readonly closes: Readonly<Record<CloseOutcome, number>>;
  /** Null when the node could not be read or the kit was stopping. */
  readonly refill: RefillResult | null;
};

export type RecyclerState = {
  readonly isRunning: boolean;
  readonly lastReport: RecycleReport | null;
  readonly lastRunAtMs: number | null;
};

export type ChannelRecycler = {
  /** One pass; a call while a pass runs gets that pass's report. */
  readonly run: () => Promise<RecycleReport>;
  readonly state: () => RecyclerState;
  readonly start: () => void;
  /** Ends the timer; a running pass asks for no further close or open. */
  readonly stop: () => void;
};

export type RecyclerClient = Pick<
  FiberRpcClient,
  "listChannels" | "shutdownChannel" | "openChannel"
>;

const REFILL_COOLDOWN_MS = 15 * 60_000;
const CLOSE_POLL_INTERVAL_MS = 5000;
// shutdown_channel's documented default, set because the README asks for it without force (:358).
const CLOSE_FEE_RATE_SHANNONS_PER_KW = 1000n;

// list_channels balances leave out the reserve (fiber-v0.10.1/docs/public-nodes.md:45-52, :269),
// so the user's whole `remote_balance` is spendable.
export function decideClose(channel: Channel, policy: RecyclePolicy, nowMs: number): CloseDecision {
  if (classifyChannel(channel, policy.servicePubkey) !== "user" || !channel.is_one_way) {
    return { refuse: "RECYCLE_NOT_USER_CHANNEL" };
  }
  if (channel.state.state_name !== "ChannelReady") return { refuse: "RECYCLE_NOT_READY" };
  const isInFlight =
    channel.pending_tlcs.length > 0 ||
    channel.received_tlc_balance > 0n ||
    channel.offered_tlc_balance > 0n;
  if (isInFlight) return { refuse: "RECYCLE_PAYMENT_IN_FLIGHT" };
  const userShannons = channel.remote_balance;
  if (userShannons === 0n) return { close: "spent" };
  if (userShannons >= policy.dustBelowShannons) return { refuse: "RECYCLE_USER_BALANCE_SPENDABLE" };
  const ageMs = nowMs - Number(channel.created_at);
  return ageMs >= policy.idleAfterMs ? { close: "idle" } : { refuse: "RECYCLE_NOT_IDLE" };
}

const noCloses = (): Record<CloseOutcome, number> => ({
  closed: 0,
  closing: 0,
  closedNotCooperative: 0,
  refusedByNode: 0,
});

const errorCodeOf = (error: unknown): string =>
  error instanceof FiberRpcError ? error.code : "UNKNOWN";

const scheduleInterval: Schedule = (tick, intervalMs) => {
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => {
    clearInterval(timer);
  };
};

export function createChannelRecycler(options: {
  readonly client: RecyclerClient;
  readonly policy: RecyclePolicy;
  readonly logger: Logger;
  readonly intervalMs: number;
  readonly closeWaitMs: number;
  readonly closePollIntervalMs?: number;
  readonly nowMs: () => number;
  readonly schedule?: Schedule;
}): ChannelRecycler {
  const { client, policy, logger } = options;
  const schedule = options.schedule ?? scheduleInterval;
  let running: Promise<RecycleReport> | undefined;
  let lastReport: RecycleReport | null = null;
  let lastRunAtMs: number | null = null;
  let isStopped = false;
  let lastOpenAtMs: number | undefined;
  let cancel: (() => void) | undefined;

  const waitForClose = async (channelId: string): Promise<CloseOutcome> => {
    const outcome = await pollUntil({
      read: async () =>
        (await client.listChannels({ include_closed: true })).find(
          (channel) => channel.channel_id === channelId,
        ),
      observe: channelWithdrawnState,
      intervalMs: options.closePollIntervalMs ?? CLOSE_POLL_INTERVAL_MS,
      timeoutMs: options.closeWaitMs,
      // Once shutdown_channel was asked, any read error is "can't confirm yet".
      isTransientError: () => true,
    });
    if (outcome.outcome === "reached") return "closed";
    return outcome.outcome === "failed" ? "closedNotCooperative" : "closing";
  };

  const close = async (channel: Channel, reason: CloseReason): Promise<CloseOutcome> => {
    const channelId = channel.channel_id;
    try {
      // No close_script: the kit's share goes to its node's own funding lock. Never `force`.
      await client.shutdownChannel({
        channel_id: channelId,
        fee_rate: CLOSE_FEE_RATE_SHANNONS_PER_KW,
      });
    } catch (error) {
      if (!isOutcomeUnknown(error)) {
        logger.warn("channel close refused", { channelId, reason, errorCode: errorCodeOf(error) });
        return "refusedByNode";
      }
    }
    const outcome = await waitForClose(channelId);
    logger.info("channel close", { channelId, reason, outcome });
    return outcome;
  };

  const refill = async (channels: readonly Channel[]): Promise<RefillResult> => {
    const service = channels.filter(
      (channel) => classifyChannel(channel, policy.servicePubkey) === "service",
    );
    if (service.some((channel) => OPENING_STATES.has(channel.state.state_name))) return "opening";
    const { floatShannons } = summarizeChannels(channels, policy.servicePubkey);
    if (!isFloatLow(floatShannons, policy.minOutboundShannons)) return "notNeeded";
    const fundingShannons = policy.refillFundingShannons;
    if (fundingShannons === undefined) return "off";
    const nowMs = options.nowMs();
    if (lastOpenAtMs !== undefined && nowMs - lastOpenAtMs < REFILL_COOLDOWN_MS) {
      return "coolingDown";
    }
    const feeRates = service
      .filter((channel) => channel.state.state_name === "ChannelReady")
      .map((channel) => channel.tlc_fee_proportional_millionths);
    const [firstRate, ...otherRates] = feeRates;
    if (firstRate === undefined) return "feeRateUnknown";
    const feeRate = otherRates.reduce((low, rate) => (rate < low ? rate : low), firstRate);
    try {
      await client.openChannel({
        pubkey: policy.servicePubkey,
        funding_amount: fundingShannons,
        public: true,
        tlc_fee_proportional_millionths: feeRate,
      });
    } catch (error) {
      const errorCode = errorCodeOf(error);
      if (isOutcomeUnknown(error)) {
        lastOpenAtMs = nowMs;
        logger.warn("service channel open not confirmed", { errorCode });
        return "unconfirmed";
      }
      logger.error("service channel open refused", { errorCode });
      return "refusedByNode";
    }
    lastOpenAtMs = nowMs;
    logger.info("service channel open requested", { fundingShannons, floatShannons });
    return "requested";
  };

  const pass = async (): Promise<RecycleReport> => {
    const closes = noCloses();
    let channels: readonly Channel[];
    try {
      channels = await client.listChannels({});
    } catch (error) {
      const node = isOutcomeUnknown(error) ? "unknown" : "failed";
      logger.warn("recycle: node not read", { node, errorCode: errorCodeOf(error) });
      return { node, closes, refill: null };
    }
    const nowMs = options.nowMs();
    for (const channel of channels) {
      if (isStopped) break;
      const decision = decideClose(channel, policy, nowMs);
      if ("close" in decision) closes[await close(channel, decision.close)] += 1;
    }
    return { node: "fresh", closes, refill: isStopped ? null : await refill(channels) };
  };

  const run = (): Promise<RecycleReport> => {
    running ??= pass()
      .then((report) => {
        lastReport = report;
        lastRunAtMs = options.nowMs();
        return report;
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  };

  const tick = (): void => {
    run().catch((error: unknown) => {
      // Recovered: one bad pass must not stop recycling; the operator sees it in the log.
      logger.error("recycle pass crashed", { error });
    });
  };

  return {
    run,
    state: () => ({ isRunning: running !== undefined, lastReport, lastRunAtMs }),
    start: () => {
      if (cancel !== undefined) return;
      isStopped = false;
      cancel = schedule(tick, options.intervalMs);
    },
    stop: () => {
      isStopped = true;
      cancel?.();
      cancel = undefined;
    },
  };
}

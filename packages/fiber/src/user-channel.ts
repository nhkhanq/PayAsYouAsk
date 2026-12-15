// The user's one-way channel: open, pay with a fee cap, close cooperatively.
import {
  checkInvoice,
  type InvoiceQuote,
  type InvoiceRefusalCode,
  type PollOutcome,
} from "@payasyouask/core";
import { toDecodedInvoice } from "#src/decoded-invoice.ts";
import {
  createExternalFundingOps,
  retryOnRefusal,
  type ExternalFundingOps,
} from "#src/external-funding.ts";
import type { FiberRpcClient } from "#src/fiber-rpc-client.ts";
import { channelReadyState, channelWithdrawnState, paymentSettledState } from "#src/poll-states.ts";
import { pollUntil } from "#src/poll-until.ts";
import { FiberRpcError, isOutcomeUnknown } from "#src/rpc-error.ts";
import type {
  Channel,
  HopRequire,
  ListChannelsParams,
  OpenChannelParams,
  PaymentResult,
  RouterHop,
  Script,
} from "#src/rpc-types.ts";

const PER_THOUSAND = 1000n;
// send_payment_with_router takes no max_fee_rate and keeps fnn's default of 5 per thousand
// (README:810), so a route whose fee is a reseller's commission is sent without pinning.
const ROUTER_MAX_FEE_RATE_PER_THOUSAND = 5n;
const ROUTER_FEE_TOO_HIGH_PATTERN = /max_fee_amount is too low/i;
// fnn answers so for a route whose fee is above max_fee_rate, or one not yet gossiped.
const NO_PATH_PATTERN = /no path found/i;
const PAYMENT_NOT_FOUND_PATTERN = /not found/i;
// Measured on fnn 0.10.1: a hop refuses a final expiry below its tlc_expiry_delta at send time.
const EXPIRY_TOO_SMALL_PATTERN = /incoming_tlc_expiry is too small/i;

export type UserChannelLogger = (line: string) => void;

export type UserChannelIntervals = {
  readonly pollIntervalMs: number;
  readonly openTimeoutMs: number;
  readonly payTimeoutMs: number;
  readonly closeTimeoutMs: number;
};

export type UserChannelOpsOptions = {
  readonly client: FiberRpcClient;
  readonly intervals: UserChannelIntervals;
  readonly logger?: UserChannelLogger;
  readonly nowMs?: () => number;
};

export type OpenOneWayChannelInput = {
  readonly resellerPubkey: string;
  readonly resellerAddress: string;
  readonly fundingShannons: bigint;
  readonly minFundingShannons: bigint;
};

export type OpenRefusalCode = "OPEN_BELOW_MINIMUM" | "OPEN_NOT_ONE_WAY";
export type OpenResult =
  | { readonly refuse: OpenRefusalCode; readonly channel?: Channel }
  | (PollOutcome<Channel | undefined> & { readonly temporaryChannelId: string });

/** The invoice must ask `amountShannons`; the reseller's fee is a routing fee paid on top. */
export type PayQuote = InvoiceQuote & { readonly routingFeeShannons: bigint };

/** Pins the payment to these hops; if fnn refuses the expiry, it is built with fnn's default. */
export type PinnedRoute = {
  readonly hops: readonly HopRequire[];
  readonly finalTlcExpiryDeltaMs?: bigint;
};

export type PayInput = {
  readonly invoice: string;
  readonly quote: PayQuote;
  readonly maxFeeRatePerThousand: bigint;
  readonly route?: PinnedRoute;
};

export type PayRefusalCode = "PAY_FEE_ABOVE_CAP" | "PAY_FEE_ABOVE_QUOTE" | InvoiceRefusalCode;
export type PaymentOutcome = PollOutcome<PaymentResult | undefined> & {
  readonly paymentHash: string;
};
export type PayResult =
  | { readonly refuse: PayRefusalCode }
  | { readonly wait: "PAY_NO_ROUTE_YET"; readonly paymentHash: string }
  | PaymentOutcome;

export type PaymentPollOptions = {
  readonly signal?: AbortSignal;
  /** Shorter than the default wait, for a check of a payment sent before a reload. */
  readonly timeoutMs?: number;
};
export type ClosePollOptions = { readonly signal?: AbortSignal };

export type CloseChannelInput = {
  readonly channelId: string;
  readonly closeScript: Script;
  readonly feeRate?: bigint;
};

export type UserChannelOps = ExternalFundingOps & {
  readonly openOneWayChannel: (input: OpenOneWayChannelInput) => Promise<OpenResult>;
  readonly pay: (input: PayInput, options?: PaymentPollOptions) => Promise<PayResult>;
  readonly waitForPayment: (
    paymentHash: string,
    options?: PaymentPollOptions,
  ) => Promise<PaymentOutcome>;
  readonly listChannels: (params?: ListChannelsParams) => Promise<readonly Channel[]>;
  readonly closeChannel: (input: CloseChannelInput) => Promise<PollOutcome<Channel | undefined>>;
  readonly waitForClose: (
    channelId: string,
    options?: ClosePollOptions,
  ) => Promise<PollOutcome<Channel | undefined>>;
};

export function maxFeeShannons(amountShannons: bigint, maxFeeRatePerThousand: bigint): bigint {
  if (maxFeeRatePerThousand <= 0n || maxFeeRatePerThousand > PER_THOUSAND) {
    throw new RangeError("maxFeeRatePerThousand must be between 1 and 1000");
  }
  return (amountShannons * maxFeeRatePerThousand) / PER_THOUSAND;
}

function isNoPath(error: unknown): boolean {
  return (
    error instanceof FiberRpcError &&
    error.code === "RPC_ERROR" &&
    NO_PATH_PATTERN.test(error.message)
  );
}

// A payment the node has not recorded yet is "can't confirm yet", like a lost reply.
function isPaymentNotYetKnown(error: unknown): boolean {
  return (
    isOutcomeUnknown(error) ||
    (error instanceof FiberRpcError &&
      error.code === "RPC_ERROR" &&
      PAYMENT_NOT_FOUND_PATTERN.test(error.message))
  );
}

const routeFeeShannons = (router: readonly RouterHop[]): bigint =>
  (router[0]?.amount_received ?? 0n) - (router.at(-1)?.amount_received ?? 0n);

export function createUserChannelOps(options: UserChannelOpsOptions): UserChannelOps {
  const { client, intervals, logger } = options;
  const nowMs = options.nowMs ?? Date.now;

  async function buildPinned(
    route: PinnedRoute,
    amount: bigint,
    deltaMs: bigint | undefined,
  ): Promise<readonly RouterHop[] | undefined> {
    const build = async (expiryMs?: bigint): Promise<readonly RouterHop[] | undefined> => {
      try {
        const expiry = expiryMs === undefined ? {} : { final_tlc_expiry_delta: expiryMs };
        return (await client.buildRouter({ amount, hops_info: route.hops, ...expiry })).router_hops;
      } catch (error) {
        // Caught only for fnn's refusal of this route; building one sends nothing.
        if (error instanceof FiberRpcError && error.code === "RPC_ERROR") return undefined;
        throw error;
      }
    };
    return (await build(deltaMs)) ?? (deltaMs === undefined ? undefined : build());
  }

  async function payPinned(
    route: PinnedRoute,
    input: PayInput,
    paymentHash: string,
    pollOptions?: PaymentPollOptions,
  ): Promise<PayResult | "FEE_ABOVE_ROUTER_CAP"> {
    const noRouteYet = (): PayResult => {
      logger?.(`payment ${paymentHash} wait PAY_NO_ROUTE_YET`);
      return { wait: "PAY_NO_ROUTE_YET", paymentHash };
    };
    const send = async (
      deltaMs?: bigint,
    ): Promise<PayResult | "EXPIRY_TOO_SMALL" | "FEE_ABOVE_ROUTER_CAP"> => {
      const router = await buildPinned(route, input.quote.amountShannons, deltaMs);
      if (router === undefined) return noRouteYet();
      if (routeFeeShannons(router) > input.quote.routingFeeShannons) {
        logger?.(`payment ${paymentHash} refused PAY_FEE_ABOVE_QUOTE`);
        return { refuse: "PAY_FEE_ABOVE_QUOTE" };
      }
      const routerCap = maxFeeShannons(
        input.quote.amountShannons,
        ROUTER_MAX_FEE_RATE_PER_THOUSAND,
      );
      if (routeFeeShannons(router) > routerCap) return "FEE_ABOVE_ROUTER_CAP";
      try {
        await client.sendPaymentWithRouter({ invoice: input.invoice, router });
      } catch (error) {
        // A refusal sent nothing, so the same invoice may be tried again; otherwise poll it.
        if (error instanceof FiberRpcError && !isOutcomeUnknown(error)) {
          if (ROUTER_FEE_TOO_HIGH_PATTERN.test(error.message)) return "FEE_ABOVE_ROUTER_CAP";
          const isTooSmall = EXPIRY_TOO_SMALL_PATTERN.test(error.message);
          return deltaMs !== undefined && isTooSmall ? "EXPIRY_TOO_SMALL" : noRouteYet();
        }
        logger?.(`payment ${paymentHash} send outcome unknown, polling`);
      }
      return waitForPayment(paymentHash, pollOptions);
    };
    const pinned = await send(route.finalTlcExpiryDeltaMs);
    if (pinned !== "EXPIRY_TOO_SMALL") return pinned;
    logger?.(`payment ${paymentHash} final expiry refused, building with fnn's default`);
    const fallback = await send();
    return fallback === "EXPIRY_TOO_SMALL" ? noRouteYet() : fallback;
  }

  async function waitForPayment(
    paymentHash: string,
    pollOptions: PaymentPollOptions = {},
  ): Promise<PaymentOutcome> {
    const { signal } = pollOptions;
    const outcome = await pollUntil({
      ...(signal === undefined ? {} : { signal }),
      read: () => client.getPayment(paymentHash),
      observe: (payment) => paymentSettledState(payment.status),
      intervalMs: intervals.pollIntervalMs,
      timeoutMs: pollOptions.timeoutMs ?? intervals.payTimeoutMs,
      isTransientError: isPaymentNotYetKnown,
    });
    logger?.(`payment ${paymentHash} ${outcome.outcome}`);
    return { ...outcome, paymentHash };
  }

  async function waitForClose(
    channelId: string,
    pollOptions: ClosePollOptions = {},
  ): Promise<PollOutcome<Channel | undefined>> {
    const { signal } = pollOptions;
    const outcome = await pollUntil({
      ...(signal === undefined ? {} : { signal }),
      read: async () =>
        (await client.listChannels({ include_closed: true })).find(
          (channel) => channel.channel_id === channelId,
        ),
      observe: channelWithdrawnState,
      intervalMs: intervals.pollIntervalMs,
      timeoutMs: intervals.closeTimeoutMs,
      // Once shutdown_channel was asked, any read error is "can't confirm yet", never a refusal.
      isTransientError: () => true,
    });
    logger?.(`channel ${channelId} close ${outcome.outcome}`);
    return outcome;
  }

  const openChannelOnceReady = (params: OpenChannelParams) =>
    retryOnRefusal(() => client.openChannel(params), {
      intervalMs: intervals.pollIntervalMs,
      onRetry: (attempt, reason) =>
        logger?.(`open_channel refused (${reason}), retry ${String(attempt)}`),
    });

  return {
    ...createExternalFundingOps({ client, intervals, ...(logger === undefined ? {} : { logger }) }),

    async openOneWayChannel(input) {
      if (input.fundingShannons < input.minFundingShannons) return { refuse: "OPEN_BELOW_MINIMUM" };
      const { resellerPubkey } = input;
      const before = new Set(
        (await client.listChannels({ pubkey: resellerPubkey, include_closed: true })).map(
          (channel) => channel.channel_id,
        ),
      );
      await client.connectPeer({ address: input.resellerAddress });
      const { temporary_channel_id: temporaryChannelId } = await openChannelOnceReady({
        pubkey: resellerPubkey,
        funding_amount: input.fundingShannons,
        public: false,
        one_way: true,
      });
      logger?.(`open_channel temporary ${temporaryChannelId}`);
      // fnn lists the channel under its final id, not the temporary one.
      const outcome = await pollUntil({
        read: async () =>
          (await client.listChannels({ pubkey: resellerPubkey, include_closed: true })).find(
            (channel) => !before.has(channel.channel_id),
          ),
        observe: channelReadyState,
        intervalMs: intervals.pollIntervalMs,
        timeoutMs: intervals.openTimeoutMs,
      });
      const channel = outcome.lastObserved;
      logger?.(`channel ${channel?.channel_id ?? "unknown"} ${outcome.outcome}`);
      if (outcome.outcome === "reached" && channel !== undefined) {
        if (!channel.is_one_way || channel.is_acceptor)
          return { refuse: "OPEN_NOT_ONE_WAY", channel };
      }
      return { ...outcome, temporaryChannelId };
    },

    async pay(input, pollOptions) {
      const { invoice, quote, maxFeeRatePerThousand } = input;
      if (quote.routingFeeShannons > maxFeeShannons(quote.amountShannons, maxFeeRatePerThousand)) {
        return { refuse: "PAY_FEE_ABOVE_CAP" };
      }
      const parsed = await client.parseInvoice(invoice);
      const paymentHash = parsed.invoice.data.payment_hash;
      const check = checkInvoice({
        invoice: toDecodedInvoice(parsed.invoice),
        quote,
        nowMs: nowMs(),
      });
      if ("refuse" in check) {
        logger?.(`payment ${paymentHash} refused ${check.refuse}`);
        return check;
      }
      if (input.route !== undefined) {
        const pinned = await payPinned(input.route, input, paymentHash, pollOptions);
        if (pinned !== "FEE_ABOVE_ROUTER_CAP") return pinned;
        logger?.(`payment ${paymentHash} fee above the pinned route's cap, sending unpinned`);
      }
      const params = { invoice, max_fee_rate: maxFeeRatePerThousand };
      const noRouteYet = (): PayResult => {
        logger?.(`payment ${paymentHash} wait PAY_NO_ROUTE_YET`);
        return { wait: "PAY_NO_ROUTE_YET", paymentHash };
      };
      let dryRunFeeShannons: bigint;
      try {
        dryRunFeeShannons = (await client.sendPayment({ ...params, dry_run: true })).fee;
      } catch (error) {
        // Caught only for "no route yet"; a dry run sends nothing, so any other error is rethrown.
        if (isNoPath(error)) return noRouteYet();
        throw error;
      }
      if (dryRunFeeShannons > quote.routingFeeShannons) {
        logger?.(`payment ${paymentHash} refused PAY_FEE_ABOVE_QUOTE`);
        return { refuse: "PAY_FEE_ABOVE_QUOTE" };
      }
      try {
        await client.sendPayment(params);
      } catch (error) {
        // Caught because after a dry run passed, the payment may exist whatever the error: poll it.
        if (isNoPath(error)) return noRouteYet();
        const code = error instanceof FiberRpcError ? error.code : "UNKNOWN";
        logger?.(`payment ${paymentHash} send error ${code}, polling`);
      }
      return waitForPayment(paymentHash, pollOptions);
    },

    waitForPayment,

    listChannels: (params) => client.listChannels(params),

    async closeChannel(input) {
      const { channelId, closeScript, feeRate } = input;
      if ((closeScript as Script | undefined) === undefined) {
        throw new RangeError("closeScript is required: the user names where the funds go");
      }
      try {
        await client.shutdownChannel({
          channel_id: channelId,
          close_script: closeScript,
          ...(feeRate === undefined ? {} : { fee_rate: feeRate }),
        });
      } catch (error) {
        // Caught only for a lost reply: the close may be under way, so poll; never ask twice.
        if (!isOutcomeUnknown(error)) throw error;
        logger?.(`shutdown_channel ${channelId} reply lost, polling`);
      }
      logger?.(`shutdown_channel ${channelId}`);
      return waitForClose(channelId);
    },

    waitForClose,
  };
}

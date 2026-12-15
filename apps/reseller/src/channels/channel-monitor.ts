import {
  FiberRpcError,
  isOutcomeUnknown,
  type Channel,
  type FiberRpcClient,
} from "@payasyouask/fiber";
import { summarizeChannels } from "#src/channels/channel-summary.ts";
import { FeeLedgerError, type FeeLedger } from "#src/channels/fee-ledger.ts";
import type { Logger } from "#src/logging/logger.ts";

/** `fresh`: the last read succeeded. `failed`: the node refused. `unknown`: no answer could be read. */
export type NodeReadStatus = "fresh" | "failed" | "unknown";

export type ChannelMonitorState = {
  readonly status: NodeReadStatus;
  /** The last channels read successfully, kept through later failures. */
  readonly channels: readonly Channel[] | undefined;
  readonly readAtMs: number | undefined;
  readonly errorCode: string | undefined;
};

export type ChannelMonitor = {
  /** One read; what the node answered, refusals and timeouts included, ends up in `state`. */
  readonly poll: () => Promise<void>;
  readonly start: () => void;
  readonly stop: () => void;
  readonly state: () => ChannelMonitorState;
};

export type Schedule = (tick: () => void, intervalMs: number) => () => void;

export const isFloatLow = (floatShannons: bigint, thresholdShannons: bigint): boolean =>
  floatShannons <= thresholdShannons;

/** True when the ready channels to the service carry their limit of payments in flight, or none is ready. */
export const needsParallelChannel = (
  inFlightCount: number,
  readyCount: number,
  maxInFlightPerChannel: number,
): boolean => inFlightCount >= readyCount * maxInFlightPerChannel;

const UNEXPECTED_ERROR_CODE = "MONITOR_ERROR";

const scheduleInterval: Schedule = (tick, intervalMs) => {
  const timer = setInterval(tick, intervalMs);
  // The monitor alone never keeps the process alive.
  timer.unref();
  return () => {
    clearInterval(timer);
  };
};

export function createChannelMonitor(options: {
  readonly client: Pick<FiberRpcClient, "listChannels">;
  readonly ledger: FeeLedger;
  readonly logger: Logger;
  readonly servicePubkey: string;
  readonly lowFloatThresholdShannons: bigint;
  readonly serviceChannelMaxInFlight: number;
  readonly intervalMs: number;
  readonly nowMs: () => number;
  readonly schedule?: Schedule;
}): ChannelMonitor {
  const { logger } = options;
  const schedule = options.schedule ?? scheduleInterval;
  let current: ChannelMonitorState = {
    status: "unknown",
    channels: undefined,
    readAtMs: undefined,
    errorCode: undefined,
  };
  let isFloatLowBefore: boolean | undefined;
  let isBusyBefore: boolean | undefined;
  let isPolling = false;
  let cancel: (() => void) | undefined;

  const noteFloat = (channels: readonly Channel[]): void => {
    const { floatShannons } = summarizeChannels(channels, options.servicePubkey);
    const isLow = isFloatLow(floatShannons, options.lowFloatThresholdShannons);
    const fields = { floatShannons, lowFloatThresholdShannons: options.lowFloatThresholdShannons };
    if (isLow && isFloatLowBefore !== true) logger.warn("float low", fields);
    if (!isLow && isFloatLowBefore === true) logger.info("float recovered", fields);
    isFloatLowBefore = isLow;
  };

  const noteLoad = (channels: readonly Channel[]): void => {
    const summary = summarizeChannels(channels, options.servicePubkey);
    const max = options.serviceChannelMaxInFlight;
    const isBusy = needsParallelChannel(
      summary.serviceInFlightCount,
      summary.serviceChannelsReadyCount,
      max,
    );
    const fields = {
      inFlight: summary.serviceInFlightCount,
      readyServiceChannels: summary.serviceChannelsReadyCount,
      maxInFlightPerChannel: max,
    };
    if (isBusy && isBusyBefore !== true)
      logger.warn("open a parallel channel to the service", fields);
    if (!isBusy && isBusyBefore === true) logger.info("service channels have room again", fields);
    isBusyBefore = isBusy;
  };

  const read = async (): Promise<void> => {
    let channels: readonly Channel[];
    try {
      channels = await options.client.listChannels({ include_closed: true });
    } catch (error) {
      // Converted to an outcome: the last good channels stay, marked with what went wrong.
      const errorCode = error instanceof FiberRpcError ? error.code : UNEXPECTED_ERROR_CODE;
      const status = isOutcomeUnknown(error) ? "unknown" : "failed";
      current = { ...current, status, errorCode };
      if (status === "unknown") logger.warn("node read not confirmed", { errorCode });
      else logger.error("node read failed", { errorCode, error });
      return;
    }
    const readAtMs = options.nowMs();
    current = { status: "fresh", channels, readAtMs, errorCode: undefined };
    noteFloat(channels);
    noteLoad(channels);
    try {
      await options.ledger.record(channels, readAtMs);
    } catch (error) {
      // Recovered: the totals stay in memory and the next read writes the file again.
      if (!(error instanceof FeeLedgerError)) throw error;
      logger.error("fee ledger not written", { error });
    }
  };

  const poll = async (): Promise<void> => {
    if (isPolling) return;
    isPolling = true;
    try {
      await read();
    } finally {
      isPolling = false;
    }
  };

  const tick = (): void => {
    poll().catch((error: unknown) => {
      // Recovered: one bad read must not stop the monitor; the operator sees it in the log.
      logger.error("channel poll crashed", { error });
    });
  };

  return {
    poll,
    start: () => {
      if (cancel !== undefined) return;
      cancel = schedule(tick, options.intervalMs);
      tick();
    },
    stop: () => {
      cancel?.();
      cancel = undefined;
    },
    state: () => current,
  };
}

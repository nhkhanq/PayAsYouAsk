import { FiberRpcError, type Channel, type FiberRpcErrorCode } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import { createChannelMonitor, needsParallelChannel } from "#src/channels/channel-monitor.ts";
import { createFeeLedger, EMPTY_FEE_LEDGER } from "#src/channels/fee-ledger.ts";
import {
  createScriptedChannelClient,
  FAKE_SERVICE_PUBKEY,
  wireChannel,
} from "#test/fixtures/fnn-list-channels.ts";
import { createLogger } from "#src/logging/logger.ts";

const THRESHOLD_SHANNONS = 1000n;

async function channelsWithFloat(floatShannons: bigint): Promise<readonly Channel[]> {
  const wire = [
    wireChannel({
      idByte: "21",
      pubkey: FAKE_SERVICE_PUBKEY,
      isAcceptor: false,
      isOneWay: false,
      state: "ChannelReady",
      localBalanceShannons: floatShannons,
    }),
  ];
  return createScriptedChannelClient(() => wire).listChannels({ include_closed: true });
}

type Step = readonly Channel[] | FiberRpcError | Promise<readonly Channel[]>;

// Assumes the client's contract: a decoded channel list, or a FiberRpcError naming what failed.
function setup(steps: Step[]) {
  const lines: string[] = [];
  let nowMs = 1_000;
  const ticks: (() => void)[] = [];
  let cancelled = 0;
  let calls = 0;
  const monitor = createChannelMonitor({
    client: {
      listChannels: () => {
        calls += 1;
        const step = steps.shift();
        if (step === undefined) throw new Error("no step scripted");
        if (step instanceof FiberRpcError) return Promise.reject(step);
        return Promise.resolve(step);
      },
    },
    ledger: createFeeLedger({
      path: "unused",
      state: EMPTY_FEE_LEDGER,
      servicePubkey: FAKE_SERVICE_PUBKEY,
      write: () => Promise.resolve(),
    }),
    logger: createLogger({ secrets: [], write: (line) => lines.push(line) }),
    servicePubkey: FAKE_SERVICE_PUBKEY,
    lowFloatThresholdShannons: THRESHOLD_SHANNONS,
    serviceChannelMaxInFlight: 30,
    intervalMs: 60_000,
    nowMs: () => nowMs,
    schedule: (tick) => {
      ticks.push(tick);
      return () => {
        cancelled += 1;
      };
    },
  });
  return {
    monitor,
    lines,
    ticks,
    advance: (ms: number) => (nowMs += ms),
    cancelled: () => cancelled,
    calls: () => calls,
  };
}

const rpcError = (code: FiberRpcErrorCode) => new FiberRpcError(code, `list_channels: ${code}`);

describe("parallel channel rule", () => {
  it("asks for a parallel channel at the limit per ready channel, or with none ready", () => {
    expect(needsParallelChannel(29, 1, 30)).toBe(false);
    expect(needsParallelChannel(30, 1, 30)).toBe(true);
    expect(needsParallelChannel(45, 2, 30)).toBe(false);
    expect(needsParallelChannel(0, 0, 30)).toBe(true);
  });
});

describe("channel monitor reads", () => {
  it("reached: a reply updates the channels, the read time and the status to fresh", async () => {
    const kit = setup([await channelsWithFloat(5000n)]);
    expect(kit.monitor.state().status).toBe("unknown");
    await kit.monitor.poll();
    expect(kit.monitor.state()).toMatchObject({ status: "fresh", readAtMs: 1_000 });
    expect(kit.monitor.state().channels).toHaveLength(1);
  });

  it.each<FiberRpcErrorCode>(["RPC_UNAUTHORIZED", "RPC_ERROR"])(
    "failed: %s keeps the last channels, status failed with the code",
    async (code) => {
      const kit = setup([await channelsWithFloat(5000n), rpcError(code)]);
      await kit.monitor.poll();
      kit.advance(60_000);
      await kit.monitor.poll();
      expect(kit.monitor.state()).toMatchObject({
        status: "failed",
        errorCode: code,
        readAtMs: 1_000,
      });
      expect(kit.monitor.state().channels).toHaveLength(1);
    },
  );

  it.each<FiberRpcErrorCode>([
    "RPC_TIMEOUT",
    "RPC_NETWORK",
    "RPC_HTTP_STATUS",
    "RPC_INVALID_RESPONSE",
  ])(
    "timeout: %s keeps the last channels and their time, status unknown, neither fresh nor failed",
    async (code) => {
      const kit = setup([await channelsWithFloat(5000n), rpcError(code)]);
      await kit.monitor.poll();
      kit.advance(60_000);
      await kit.monitor.poll();
      expect(kit.monitor.state()).toMatchObject({
        status: "unknown",
        errorCode: code,
        readAtMs: 1_000,
      });
      expect(kit.lines.join("\n")).not.toContain("node read failed");
    },
  );

  it("a timeout before any read leaves no channels at all", async () => {
    const kit = setup([rpcError("RPC_TIMEOUT")]);
    await kit.monitor.poll();
    expect(kit.monitor.state()).toMatchObject({ status: "unknown", channels: undefined });
  });
});

describe("channel monitor float alert", () => {
  it("logs one warn when float falls to the threshold, nothing while low, one info on recovery", async () => {
    const kit = setup([
      await channelsWithFloat(THRESHOLD_SHANNONS + 1n),
      await channelsWithFloat(THRESHOLD_SHANNONS),
      await channelsWithFloat(THRESHOLD_SHANNONS - 1n),
      await channelsWithFloat(THRESHOLD_SHANNONS + 500n),
    ]);
    const messages = () => kit.lines.map((line) => (JSON.parse(line) as { msg: string }).msg);
    await kit.monitor.poll();
    expect(messages()).not.toContain("float low");
    await kit.monitor.poll();
    await kit.monitor.poll();
    expect(messages().filter((msg) => msg === "float low")).toHaveLength(1);
    await kit.monitor.poll();
    expect(messages().filter((msg) => msg === "float recovered")).toHaveLength(1);
    const warn = kit.lines.find((line) => line.includes("float low")) ?? "";
    expect(JSON.parse(warn)).toMatchObject({ level: "warn", floatShannons: "1000" });
  });
});

describe("channel monitor timing", () => {
  it("never overlaps a poll still in flight with the next tick", async () => {
    let release: (channels: readonly Channel[]) => void = () => undefined;
    const slow = new Promise<readonly Channel[]>((resolve) => {
      release = resolve;
    });
    const kit = setup([slow, await channelsWithFloat(5000n)]);
    kit.monitor.start();
    const [tick] = kit.ticks;
    tick?.();
    tick?.();
    expect(kit.calls()).toBe(1);
    release(await channelsWithFloat(4000n));
    await new Promise((resolve) => setImmediate(resolve));
    tick?.();
    expect(kit.calls()).toBe(2);
  });

  it("stop clears the timer", () => {
    const kit = setup([[]]);
    kit.monitor.start();
    kit.monitor.stop();
    expect(kit.cancelled()).toBe(1);
  });
});

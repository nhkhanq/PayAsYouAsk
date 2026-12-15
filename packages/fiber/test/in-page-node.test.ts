import { describe, expect, it } from "vitest";
import { fakeInstance, type FakeStores } from "#test/fixtures/fake-fiber-instance.ts";
import { InPageNodeError, startInPageNode, type StartInPageNodeInput } from "#src/in-page-node.ts";
import { createUserChannelOps } from "#src/user-channel.ts";

const KEYS = { nodeKey: new Uint8Array(32).fill(7), ckbKey: new Uint8Array(32).fill(9) };
const PREFIX = "/payasyouask/testnet";
const RESELLER = "03e25e060e8ac7db59fb075ca3509928b025e790f3db2158ba9e6d54c32f6ace03";
const INTERVALS = { pollIntervalMs: 1, openTimeoutMs: 30, payTimeoutMs: 30, closeTimeoutMs: 30 };

function input(
  fiber: StartInPageNodeInput["fiber"],
  overrides: Partial<StartInPageNodeInput> = {},
): StartInPageNodeInput {
  return {
    fiber,
    config: "fiber: {}",
    keys: KEYS,
    databasePrefix: PREFIX,
    startTimeoutMs: 50,
    knownChannelIds: [],
    ...overrides,
  };
}

describe("startInPageNode", () => {
  it("starts with the keys and prefix and lists channels including closed ones", async () => {
    const fiber = fakeInstance(new Map());
    const result = await startInPageNode(input(fiber));
    expect("started" in result).toBe(true);
    expect(fiber.started).toEqual({ prefix: PREFIX, keys: [KEYS.nodeKey, KEYS.ckbKey] });
    expect(fiber.calls).toEqual([{ name: "list_channels", args: [{ include_closed: true }] }]);
  });

  it("restores the channel after a reload with the same keys and storage", async () => {
    const stores: FakeStores = new Map();
    const first = await startInPageNode(input(fakeInstance(stores)));
    if (!("started" in first)) throw new Error("expected a started node");
    const ops = createUserChannelOps({ client: first.started.client, intervals: INTERVALS });
    const opened = await ops.openOneWayChannel({
      resellerPubkey: RESELLER,
      resellerAddress: "/ip4/127.0.0.1/tcp/8228/ws",
      fundingShannons: 50_000_000_000n,
      minFundingShannons: 1n,
    });
    if (!("outcome" in opened) || opened.lastObserved === undefined) throw new Error("not opened");
    const channelId = opened.lastObserved.channel_id;
    await first.started.stop();

    const reloaded = fakeInstance(stores);
    const second = await startInPageNode(input(reloaded, { knownChannelIds: [channelId] }));
    expect("started" in second && second.started.channels.map((c) => c.channel_id)).toEqual([
      channelId,
    ]);
    expect(reloaded.calls.map((call) => call.name)).toEqual(["list_channels"]);
  });

  it("refuses NODE_STORAGE_LOST on another prefix and never connects a peer", async () => {
    const stores: FakeStores = new Map([[PREFIX, [`0x${"ab".repeat(32)}`]]]);
    const wiped = fakeInstance(stores);
    const result = await startInPageNode(
      input(wiped, { databasePrefix: "/other", knownChannelIds: [`0x${"ab".repeat(32)}`] }),
    );
    expect(result).toEqual({
      refuse: "NODE_STORAGE_LOST",
      missingChannelIds: [`0x${"ab".repeat(32)}`],
    });
    expect(wiped.calls.map((call) => call.name)).not.toContain("connect_peer");
  });

  it("reports a start that never resolves as a timeout and stops the node", async () => {
    const fiber = fakeInstance(new Map(), { hangOnStart: true });
    const result = await startInPageNode(input(fiber));
    expect(result).toMatchObject({ timeout: "NODE_START_TIMEOUT" });
    expect(fiber.stops.count).toBe(1);
  });

  it("stops a node whose start finishes after the timeout, and reports the stop", async () => {
    const fiber = fakeInstance(new Map(), { startAfterMs: 80 });
    const result = await startInPageNode(input(fiber, { startTimeoutMs: 20 }));
    if (!("timeout" in result)) throw new Error("expected a timeout");
    expect(await result.stopped).toEqual({ ok: true });
    expect(fiber.stops.count).toBe(1);
    expect(fiber.calls).toEqual([]);
  });

  it("stops the node and rethrows when the first channel listing fails", async () => {
    const fiber = fakeInstance(new Map(), {
      extra: {
        ["list_channels"]: () => {
          throw new Error("Fiber worker failed");
        },
      },
    });
    await expect(startInPageNode(input(fiber))).rejects.toMatchObject({ code: "RPC_NETWORK" });
    expect(fiber.stops.count).toBe(1);
  });

  it("wraps a failed start as NODE_START_FAILED", async () => {
    const fiber = { ...fakeInstance(new Map()), start: () => Promise.reject(new Error("boom")) };
    const error: unknown = await startInPageNode(input(fiber)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InPageNodeError);
    expect(error).toMatchObject({ code: "NODE_START_FAILED" });
  });

  it("refuses keys that are not 32 bytes", async () => {
    const keys = { nodeKey: new Uint8Array(31), ckbKey: KEYS.ckbKey };
    await expect(startInPageNode(input(fakeInstance(new Map()), { keys }))).rejects.toThrow(
      RangeError,
    );
  });
});

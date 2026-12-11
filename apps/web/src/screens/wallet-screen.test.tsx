// @vitest-environment jsdom
import { ccc } from "@ckb-ccc/core";
import type { PollOutcome } from "@payasyouask/core";
import type { Channel, ChannelStateName, StoredNode, UserChannelOps } from "@payasyouask/fiber";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "#src/i18n/i18n-context.tsx";
import type { NodeStatus } from "#src/node/node-runtime.ts";
import { WalletScreen, type WalletServices } from "#src/screens/wallet-screen.tsx";
import type { SetupRecord } from "#src/redeem/setup-record.ts";
import type { BackupMark } from "#src/wallet/backup-mark.ts";

const PREFIX = "payasyouask:testnet:one";
const CHANNEL_ID = `0x${"22".repeat(32)}`;
const CLOSING_TX = `0x${"e3".repeat(32)}`;
const SWEEP_TX = `0x${"5e".repeat(32)}`;
const ADDRESS =
  "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthyw" +
  "aa50xwsq0efx5ueqldalx4sr4n7rem4cv8cngq3kcyk4ydl";
// Offline: parsing an address makes no request.
const owner = ccc.ClientPublicTestnet.open({ urls: ["http://127.0.0.1:9/unreachable"] });

function channelIn(
  stateName: ChannelStateName,
  stateFlags: readonly string[] = [],
  shutdownTxHash?: string,
): Channel {
  return {
    channel_id: CHANNEL_ID,
    is_public: false,
    is_acceptor: false,
    is_one_way: true,
    channel_outpoint: undefined,
    pubkey: `02${"aa".repeat(32)}`,
    funding_udt_type_script: undefined,
    state: { state_name: stateName, state_flags: stateFlags },
    local_balance: 39_670_000_000n,
    offered_tlc_balance: 0n,
    remote_balance: 0n,
    received_tlc_balance: 0n,
    pending_tlcs: [],
    latest_commitment_transaction_hash: undefined,
    created_at: 0n,
    enabled: true,
    tlc_expiry_delta: 0n,
    tlc_fee_proportional_millionths: 0n,
    shutdown_transaction_hash: shutdownTxHash,
    failure_detail: undefined,
  };
}

type Fakes = {
  readonly status: NodeStatus;
  readonly listed?: readonly Channel[];
  readonly mark?: BackupMark;
  readonly closeOutcome?: PollOutcome<Channel | undefined>;
  readonly closeError?: Error;
  readonly onChainShannons?: bigint;
  readonly hasNoNode?: boolean;
  readonly setup?: SetupRecord;
};

function fakeServices(fakes: Fakes) {
  const calls: string[] = [];
  let status = fakes.status;
  const listeners = new Set<() => void>();
  const stored: StoredNode = {
    keys: { nodeKey: new Uint8Array(32).fill(1), ckbKey: new Uint8Array(32).fill(2) },
    databasePrefix: PREFIX,
    knownChannels: [{ channelId: CHANNEL_ID, peerPubkey: `02${"aa".repeat(32)}` }],
  };
  const ops: Pick<UserChannelOps, "closeChannel" | "waitForClose" | "listChannels"> = {
    listChannels: () => {
      calls.push("listChannels");
      return Promise.resolve(fakes.listed ?? ("phase" in status ? status.channels : []));
    },
    closeChannel: () => {
      calls.push("closeChannel");
      if (fakes.closeError !== undefined) return Promise.reject(fakes.closeError);
      return Promise.resolve(fakes.closeOutcome ?? { outcome: "timeout", lastObserved: undefined });
    },
    waitForClose: () => {
      calls.push("waitForClose");
      return new Promise(() => undefined);
    },
  };
  const unused = (): never => {
    throw new Error("not used in this test");
  };
  let statusReads = 0;
  const services: WalletServices = {
    runtime: {
      getStatus: () => status,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      stop: () => {
        calls.push("stop");
        status = { stopped: "NODE_STOPPED" };
        for (const listener of listeners) listener();
        return Promise.resolve();
      },
    },
    channelOps: () => (fakes.hasNoNode === true ? undefined : ops),
    store: {
      load: () => Promise.resolve(stored),
      loadSetup: () => Promise.resolve(fakes.setup),
      loadBackupMark: () => Promise.resolve(fakes.mark),
      saveBackupMark: unused,
      replaceNode: unused,
      subscribeBackupMark: () => () => undefined,
    },
    ckbClient: () => owner.value,
    sweepPort: () => ({
      onChainShannons: () => Promise.resolve(fakes.onChainShannons ?? 0n),
      signSweep: () => {
        calls.push("signSweep");
        return Promise.resolve({ txHash: SWEEP_TX, signedTx: "0x00" });
      },
      broadcast: () => Promise.resolve(SWEEP_TX),
      // The first poll sees nothing; the resumed poll never answers, so the test ends there.
      readStatus: () =>
        ++statusReads === 1 ? Promise.resolve(undefined) : new Promise(() => undefined),
    }),
    lockStore: () => Promise.resolve({ ok: { release: () => calls.push("release") } }),
    newDatabasePrefix: unused,
    databases: () => ({
      databases: () => Promise.reject(new Error("IndexedDB is unavailable")),
      deleteDatabase: unused,
    }),
    saveFile: unused,
    reload: unused,
    nowMs: () => 0,
    intervals: { resumeDelayMs: 0, sweep: { pollIntervalMs: 1, timeoutMs: 0 } },
  };
  return { services, calls };
}

let container: HTMLDivElement;
let root: Root;

async function settle(run: () => void = () => undefined): Promise<void> {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function show(services: WalletServices): Promise<void> {
  await settle(() => {
    root.render(
      <I18nProvider>
        <WalletScreen services={services} />
      </I18nProvider>,
    );
  });
}

async function withdrawTo(address: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>("#withdraw-address");
  if (input === null) throw new Error("no address field");
  input.value = address;
  await settle(() => {
    input.form?.requestSubmit();
  });
  await settle();
}

const resultOf = (state: string): HTMLElement | null =>
  container.querySelector(`[data-state="${state}"]`);
const removeButton = (): HTMLButtonElement | null =>
  container.querySelector("button[data-action=clear]");
const buttonNamed = (name: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll("button")].find((button) => button.textContent === name);

async function confirmAndRemove(): Promise<void> {
  await settle(() => {
    container.querySelector<HTMLInputElement>("input[name=confirmClear]")?.click();
  });
  await settle(() => {
    removeButton()?.click();
  });
  await settle();
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => {
    root.unmount();
    return Promise.resolve();
  });
  container.remove();
});

afterAll(async () => {
  await owner.dispose();
});

describe("wallet screen: links", () => {
  it("links to redeeming a voucher and to giving one", async () => {
    const { services } = fakeServices({ status: { phase: "ready", channels: [] } });
    await show(services);
    expect(container.querySelector("a[href='#/redeem']")?.textContent).toBe("Redeem a voucher");
    expect(container.querySelector("a[href='#/gift']")).not.toBeNull();
  });
});

describe("wallet screen: remove this node", () => {
  it("warns that no backup exists, and keeps Remove disabled until confirmed", async () => {
    const { services } = fakeServices({ status: { phase: "ready", channels: [] } });
    await show(services);
    const warning = resultOf("clear-warning");
    expect(warning?.getAttribute("data-code")).toBe("CLEAR_NO_BACKUP");
    expect(warning?.getAttribute("role")).toBe("alert");
    expect(removeButton()?.disabled).toBe(true);
    const confirm = container.querySelector<HTMLInputElement>("input[name=confirmClear]");
    await settle(() => {
      confirm?.click();
    });
    expect(removeButton()?.disabled).toBe(false);
  });

  it("shows no warning once the backup mark matches the keys", async () => {
    const { services } = fakeServices({
      status: { phase: "ready", channels: [] },
      mark: { databasePrefix: PREFIX },
    });
    await show(services);
    expect(resultOf("clear-warning")).toBeNull();
    expect(removeButton()).not.toBeNull();
  });

  it("refuses while a channel is open and offers no Remove button", async () => {
    const { services } = fakeServices({
      status: { phase: "ready", channels: [channelIn("ChannelReady")] },
    });
    await show(services);
    expect(resultOf("clear-refused")?.getAttribute("data-code")).toBe("CLEAR_CHANNEL_OPEN");
    expect(removeButton()).toBeNull();
  });

  it("refuses on a channel open in the fresh listing, and stops nothing", async () => {
    const { services, calls } = fakeServices({
      status: { phase: "ready", channels: [] },
      listed: [channelIn("ChannelReady")],
    });
    await show(services);
    await confirmAndRemove();
    expect(resultOf("clear-refused")?.getAttribute("data-code")).toBe("CLEAR_CHANNEL_OPEN");
    expect(calls).toEqual(["listChannels"]);
  });

  it("refuses while a voucher is being redeemed into this node, and stops nothing", async () => {
    const { services, calls } = fakeServices({
      status: { phase: "ready", channels: [] },
      setup: {
        step: "transfer",
        txHash: `0x${"ab".repeat(32)}`,
        amountShannons: 15_000_000_000n,
        reserveShannons: 10_000_000_000n,
        valueUsdCents: 100n,
        isRateSimulated: true,
        resellerPubkey: `02${"aa".repeat(32)}`,
        resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
        startedAtMs: 1,
      },
    });
    await show(services);
    await confirmAndRemove();
    const refused = resultOf("clear-refused");
    expect(refused?.getAttribute("data-code")).toBe("CLEAR_SETUP_IN_PROGRESS");
    expect(refused?.textContent).toContain("being redeemed");
    expect(calls).not.toContain("stop");
  });

  it("keeps showing the section and the error once the node was stopped for removal", async () => {
    const { services, calls } = fakeServices({ status: { phase: "ready", channels: [] } });
    await show(services);
    await confirmAndRemove();
    expect(calls).toEqual(["listChannels", "stop", "release"]);
    expect(resultOf("error")?.textContent).toContain("Nothing was sent");
  });
});

describe("wallet screen: withdraw", () => {
  const ready: NodeStatus = { phase: "ready", channels: [channelIn("ChannelReady")] };

  it("shows the closing transaction once the close is cooperative", async () => {
    const closed = channelIn("Closed", ["COOPERATIVE"], CLOSING_TX);
    const { services } = fakeServices({
      status: ready,
      closeOutcome: { outcome: "reached", lastObserved: closed },
    });
    await show(services);
    await withdrawTo(ADDRESS);
    const reached = resultOf("withdraw-reached");
    expect(reached?.textContent).toContain(CLOSING_TX);
    expect(reached?.textContent).toContain(ADDRESS);
  });

  it("says a forced close did not pay the address, and names no transaction", async () => {
    const forced = channelIn("Closed", ["UNCOOPERATIVE_REMOTE"], CLOSING_TX);
    const { services } = fakeServices({
      status: ready,
      closeOutcome: { outcome: "failed", lastObserved: forced },
    });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(resultOf("withdraw-failed")).not.toBeNull();
    expect(container.textContent).not.toContain(CLOSING_TX);
  });

  it("shows a timeout as not confirmed, never as paid, and only polls again", async () => {
    const { services, calls } = fakeServices({
      status: ready,
      closeOutcome: { outcome: "timeout", lastObserved: channelIn("ShuttingDown") },
    });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(resultOf("withdraw-timeout")?.getAttribute("role")).toBe("alert");
    expect(resultOf("withdraw-reached")).toBeNull();
    expect(calls).toEqual(["listChannels", "closeChannel", "waitForClose"]);
  });

  it("closes a channel opened after the node started, read fresh at click time", async () => {
    const closed = channelIn("Closed", ["COOPERATIVE"], CLOSING_TX);
    const { services, calls } = fakeServices({
      status: { phase: "ready", channels: [] },
      listed: [channelIn("ChannelReady")],
      closeOutcome: { outcome: "reached", lastObserved: closed },
    });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(resultOf("withdraw-reached")?.textContent).toContain(CLOSING_TX);
    expect(calls).toEqual(["listChannels", "closeChannel"]);
  });

  it("shows a refused close as not done, and does not poll it", async () => {
    const { services, calls } = fakeServices({
      status: ready,
      closeError: new Error("shutdown_channel: Channel not found"),
    });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(resultOf("error")?.textContent).toContain("Nothing was sent");
    expect(calls).toEqual(["listChannels", "closeChannel"]);
  });

  it("never closes again while a timeout is being polled", async () => {
    const { services, calls } = fakeServices({ status: ready });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(buttonNamed("Withdraw")?.disabled).toBe(true);
    await withdrawTo(ADDRESS);
    expect(calls.filter((call) => call === "closeChannel")).toHaveLength(1);
  });

  it("refuses a mainnet address before anything is closed", async () => {
    const { services, calls } = fakeServices({ status: ready });
    await show(services);
    await withdrawTo(`ckb1${ADDRESS.slice(4)}`);
    expect(resultOf("refused")?.getAttribute("data-code")).toBe("ADDRESS_NETWORK_MISMATCH");
    expect(calls).toEqual([]);
  });
});

describe("wallet screen: send on-chain money", () => {
  async function sendOnChain(): Promise<void> {
    const input = container.querySelector<HTMLInputElement>("#withdraw-address");
    if (input !== null) input.value = ADDRESS;
    await settle(() => {
      buttonNamed("Send it to this address")?.click();
    });
    await settle();
  }

  it("refuses while the node has not listed its channels, and builds nothing", async () => {
    const { services, calls } = fakeServices({
      status: { phase: "starting", channels: [] },
      hasNoNode: true,
      onChainShannons: 70_000_000_000n,
    });
    await show(services);
    await sendOnChain();
    expect(resultOf("refused")?.getAttribute("data-code")).toBe("SWEEP_CHANNEL_OPENING");
    expect(calls).not.toContain("signSweep");
  });

  it("refuses while a voucher's channel open is asked but not listed yet, and builds nothing", async () => {
    const { services, calls } = fakeServices({
      status: { phase: "ready", channels: [] },
      onChainShannons: 70_000_000_000n,
      setup: {
        step: "channel",
        txHash: `0x${"ab".repeat(32)}`,
        amountShannons: 15_000_000_000n,
        reserveShannons: 10_000_000_000n,
        valueUsdCents: 100n,
        isRateSimulated: true,
        resellerPubkey: `02${"aa".repeat(32)}`,
        resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
        priorChannelIds: [],
        openAskedAtMs: 2,
        startedAtMs: 1,
      },
    });
    await show(services);
    await sendOnChain();
    const refused = resultOf("refused");
    expect(refused?.getAttribute("data-code")).toBe("SWEEP_SETUP_OPENING");
    expect(refused?.textContent).toContain("Open Redeem a voucher");
    expect(calls).not.toContain("signSweep");
  });

  it("never sends again while a timeout is being polled", async () => {
    const { services, calls } = fakeServices({
      status: { phase: "ready", channels: [] },
      onChainShannons: 70_000_000_000n,
    });
    await show(services);
    await sendOnChain();
    expect(resultOf("sweep-timeout")?.textContent).toContain(SWEEP_TX);
    expect(buttonNamed("Send it to this address")?.disabled).toBe(true);
    await sendOnChain();
    expect(calls.filter((call) => call === "signSweep")).toHaveLength(1);
  });
});

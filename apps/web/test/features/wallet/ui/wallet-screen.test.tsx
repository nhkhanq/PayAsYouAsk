// @vitest-environment jsdom
import { ccc } from "@ckb-ccc/core";
import type { PollOutcome } from "@payasyouask/core";
import type { Channel, ChannelStateName, StoredNode, UserChannelOps } from "@payasyouask/fiber";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { getPageSpendingStore } from "#src/shared/payments/spending-store.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import { WalletScreen } from "#src/features/wallet/ui/wallet-screen.tsx";
import type { WalletServices } from "#src/features/wallet/wallet-services.ts";
import type { RedeemSetup } from "#src/features/redeem/redeem-setup.ts";
import type { SetupState, WithdrawPartInput } from "#src/features/redeem/setup-state.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import type { BackupMark } from "#src/shared/node/backup-mark.ts";
import type { FundFromJoyIdDeps } from "#src/features/wallet/fund-from-joyid.ts";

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

const confirmWithdrawButton = (): HTMLButtonElement | null =>
  document.body.querySelector<HTMLButtonElement>("button[data-action=confirm-withdraw]");

/** Asks to withdraw; the close starts only once the dialog is confirmed, unless told not to. */
async function withdrawTo(address: string, isConfirmed = true): Promise<void> {
  const input = container.querySelector<HTMLInputElement>("#withdraw-address");
  if (input === null) throw new Error("no address field");
  input.value = address;
  await settle(() => {
    input.form?.requestSubmit();
  });
  await settle();
  if (!isConfirmed) return;
  await settle(() => {
    confirmWithdrawButton()?.click();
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
    expect(container.querySelector("a[href='#/redeem']")?.textContent).toBe("Redeem");
    expect(container.querySelector("a[href='#/gift']")).not.toBeNull();
  });

  it("shows a short node id, never the whole one, and never calls it an address", async () => {
    const nodeId = `02${"ab".repeat(32)}`;
    const { services } = fakeServices({ status: { phase: "ready", channels: [], nodeId } });
    await show(services);
    expect(container.textContent).toContain(`ID ${nodeId.slice(0, 10)}`);
    expect(container.querySelector(`[title*="not an address"]`)).not.toBeNull();
    expect(container.textContent).not.toContain(nodeId);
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
    expect(refused?.textContent).toContain("voucher setup is still running");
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

function fixedSetup(state: SetupState) {
  const asked: WithdrawPartInput[] = [];
  const calls: string[] = [];
  const setup: RedeemSetup = {
    getState: () => state,
    subscribe: () => () => undefined,
    resume: () => Promise.resolve(),
    start: () => Promise.resolve(),
    retry: () => {
      calls.push("retry");
      return Promise.resolve();
    },
    discard: () => Promise.resolve(),
    withdrawPart: (input) => {
      asked.push(input);
      return Promise.resolve();
    },
    stop: () => undefined,
  };
  return { setup, asked, calls };
}

async function withdrawPartTo(address: string, amount: string): Promise<void> {
  const field = container.querySelector<HTMLInputElement>("#withdraw-amount");
  if (field === null) throw new Error("no amount field");
  field.value = amount;
  await withdrawTo(address);
}

describe("wallet screen: withdraw part of the channel", () => {
  const ready: NodeStatus = { phase: "ready", channels: [channelIn("ChannelReady")] };
  const SEND_TX = `0x${"5d".repeat(32)}`;
  const view = { amountShannons: 10_000_000_000n, address: ADDRESS };

  it("asks to confirm the amount, then hands it to the setup, closing nothing itself", async () => {
    const fixed = fixedSetup({ kind: "idle" });
    const { services, calls } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    await withdrawPartTo(ADDRESS, "100");
    expect(fixed.asked).toEqual([
      { amountShannons: 10_000_000_000n, to: expect.anything() as unknown, address: ADDRESS },
    ]);
    expect(calls).not.toContain("closeChannel");
  });

  it("takes an amount of the whole balance or more as a withdrawal of everything", async () => {
    const fixed = fixedSetup({ kind: "idle" });
    const { services, calls } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    await withdrawPartTo(ADDRESS, "100000");
    expect(fixed.asked).toEqual([]);
    expect(calls).toContain("closeChannel");
  });

  it("fills the whole balance with Max, which withdraws everything", async () => {
    const fixed = fixedSetup({ kind: "idle" });
    const { services, calls } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    await settle(() => {
      container.querySelector<HTMLButtonElement>("button[data-action=withdraw-max]")?.click();
    });
    const field = container.querySelector<HTMLInputElement>("#withdraw-amount");
    expect(field?.value).toBe("396.7");
    await withdrawTo(ADDRESS);
    expect(fixed.asked).toEqual([]);
    expect(calls).toContain("closeChannel");
  });

  it("refuses an amount that is not one, sending nothing", async () => {
    const fixed = fixedSetup({ kind: "idle" });
    const { services, calls } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    await withdrawPartTo(ADDRESS, "abc");
    expect(resultOf("refused")?.getAttribute("data-code")).toBe("AMOUNT_INVALID");
    expect(confirmWithdrawButton()).toBeNull();
    expect(fixed.asked).toEqual([]);
    expect(calls).not.toContain("closeChannel");
  });

  it("shows each step of a withdrawal under way and allows nothing else meanwhile", async () => {
    const fixed = fixedSetup({
      kind: "working",
      step: "channel",
      isWaitingForNode: false,
      withdrawal: { ...view, phase: "sending", sendTxHash: SEND_TX },
    });
    const { services } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    expect(resultOf("part-sending")?.textContent).toContain("Sending 100 CKB");
    const submit = container
      .querySelector("#withdraw-address")
      ?.closest("form")
      ?.querySelector<HTMLButtonElement>("button[type=submit]");
    expect(submit?.disabled).toBe(true);
  });

  it("shows the send's transaction once the channel is open again", async () => {
    const fixed = fixedSetup({
      kind: "ready",
      channelId: CHANNEL_ID,
      transfer: { amountShannons: 1n, isRateSimulated: false },
      withdrawal: { ...view, phase: "opening", sendTxHash: SEND_TX },
    });
    const { services } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    const done = resultOf("part-done");
    expect(done?.textContent).toBe(
      `Withdrew 100 CKB to ${ADDRESS.slice(0, 8)}…${ADDRESS.slice(-6)}. Your channel is open again.`,
    );
    expect(done?.getAttribute("data-tx")).toBe(SEND_TX);
  });

  it("offers to try a refused send again", async () => {
    const fixed = fixedSetup({
      kind: "refused",
      step: "channel",
      code: "WITHDRAW_SEND_REJECTED",
      next: "retry",
      canDiscard: true,
      withdrawal: { ...view, phase: "sending" },
    });
    const { services } = fakeServices({ status: ready });
    await show({ ...services, setup: fixed.setup });
    expect(resultOf("part-refused")?.textContent).toContain("nothing left");
    await settle(() => {
      container.querySelector<HTMLButtonElement>("button[data-action=retry-part]")?.click();
    });
    expect(fixed.calls).toEqual(["retry"]);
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
    expect(reached?.getAttribute("data-tx")).toBe(CLOSING_TX);
    expect(reached?.textContent).toBe(
      `Withdrew everything to ${ADDRESS.slice(0, 8)}…${ADDRESS.slice(-6)}.`,
    );
  });

  it("withdraws with every spending limit reached", async () => {
    const spending = getPageSpendingStore();
    spending.saveLimits({ dailyShannons: 0n, perModelShannons: new Map([["fast-chat", 0n]]) });
    spending.recordSpend({
      id: "message-1",
      model: "fast-chat",
      totalShannons: 1n,
      atMs: Date.now(),
      isConfirmed: false,
    });
    const closed = channelIn("Closed", ["COOPERATIVE"], CLOSING_TX);
    const { services, calls } = fakeServices({
      status: ready,
      closeOutcome: { outcome: "reached", lastObserved: closed },
    });
    await show(services);
    await withdrawTo(ADDRESS);
    expect(calls).toContain("closeChannel");
    expect(resultOf("withdraw-reached")?.getAttribute("data-tx")).toBe(CLOSING_TX);
    window.localStorage.clear();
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
    expect(resultOf("withdraw-reached")?.getAttribute("data-tx")).toBe(CLOSING_TX);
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
    const submit = container
      .querySelector("#withdraw-address")
      ?.closest("form")
      ?.querySelector<HTMLButtonElement>("button[type=submit]");
    expect(submit?.disabled).toBe(true);
    await withdrawTo(ADDRESS);
    expect(calls.filter((call) => call === "closeChannel")).toHaveLength(1);
  });

  it("closes nothing until the user confirms, and closes nothing when they cancel", async () => {
    const { services, calls } = fakeServices({ status: ready });
    await show(services);
    await withdrawTo(ADDRESS, false);
    expect(confirmWithdrawButton()).not.toBeNull();
    expect(calls.filter((call) => call === "closeChannel")).toEqual([]);
    await settle(() => {
      [...document.body.querySelectorAll("button")]
        .find((button) => button.textContent === "Cancel")
        ?.click();
    });
    await settle();
    expect(calls.filter((call) => call === "closeChannel")).toEqual([]);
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
    expect(refused?.textContent).toContain("Follow it in Redeem a voucher");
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

const UNSIGNED_FAKE = {
  version: "0x0",
  cell_deps: [],
  header_deps: [],
  inputs: [],
  outputs: [],
  outputs_data: [],
  witnesses: [],
};

function fundingFake(calls: string[], signedTx?: FundFromJoyIdDeps["chain"]["signedTx"]) {
  let signNow: (signed: unknown) => void = () => undefined;
  const wallet = { code_hash: `0x${"d2".repeat(32)}`, hash_type: "type", args: "0x00" } as const;
  const funding: FundFromJoyIdDeps = {
    joyId: {
      isInstalledApp: () => false,
      connect: () => Promise.resolve({ ok: { address: "ckt1q", keyType: "main_key" } }),
      openSigning: () => ({
        outcome: new Promise((resolve) => {
          signNow = (signed) => {
            resolve({ signed });
          };
        }),
        cancel: () => undefined,
      }),
    },
    chain: {
      lockOf: () => Promise.resolve(wallet),
      joyIdCellDeps: () => Promise.resolve([]),
      balanceShannons: () => Promise.resolve(1_000_000_000_000n),
      inputCells: () => Promise.resolve([{ lock: wallet, capacityShannons: 20_000_000_000n }]),
      signRequestTx: () => Promise.resolve({ tx: {} as never, witnessIndexes: [0] }),
      signedTx: signedTx ?? (() => undefined),
    },
    ops: () => ({
      openForExternalFunding: () =>
        Promise.resolve({ opened: { channelId: CHANNEL_ID, unsignedFundingTx: UNSIGNED_FAKE } }),
      submitFunding: () => {
        calls.push("submit");
        return Promise.resolve({ submitted: { fundingTxHash: undefined } });
      },
      waitForFunding: () => {
        calls.push("waitForFunding");
        return Promise.resolve({ outcome: "failed", lastObserved: undefined });
      },
      abandonOpening: (channelId) => {
        calls.push(`abandon ${channelId}`);
        return Promise.resolve({ outcome: "reached", lastObserved: undefined });
      },
    }),
    rememberChannel: () => Promise.reject(new Error("never remembered")),
    reseller: { pubkey: `03${"e2".repeat(32)}`, address: "/x", minFundingShannons: 1n },
    appName: "app",
    redirectUrl: "https://app.example/",
    nowMs: () => 0,
  };
  return {
    funding,
    sign: (signed: unknown) => {
      signNow(signed);
    },
  };
}

describe("wallet screen: fund from JoyID", () => {
  const ready: NodeStatus = { phase: "ready", channels: [] };

  it("explains that funding is unavailable when the reseller node is not configured", async () => {
    const { services } = fakeServices({ status: ready });
    await show(services);
    expect(resultOf("fund-unavailable")?.getAttribute("data-code")).toBe("FUND_UNAVAILABLE");
  });

  it("shows not-funded only after a cancel whose abandon was confirmed", async () => {
    const calls: string[] = [];
    const { funding } = fundingFake(calls);
    const { services } = fakeServices({ status: ready });
    await show({ ...services, funding });
    const input = container.querySelector<HTMLInputElement>("#fund-amount");
    if (input === null) throw new Error("no amount field");
    input.value = "200";
    await settle(() => {
      input.form?.requestSubmit();
    });
    await settle();
    expect(resultOf("fund-awaiting")).not.toBeNull();
    await settle(() => {
      container.querySelector<HTMLButtonElement>("button[data-action=fund-cancel]")?.click();
    });
    await settle();
    expect(calls).toEqual([`abandon ${CHANNEL_ID}`]);
    expect(resultOf("fund-not-funded")).not.toBeNull();
  });

  it("drops Cancel once submitted, and re-checks a failed result only after a pause", async () => {
    const calls: string[] = [];
    const signed = { ...UNSIGNED_FAKE, witnesses: ["0xab"] };
    const { funding, sign } = fundingFake(calls, () => signed);
    const { services } = fakeServices({ status: ready });
    const intervals = { ...services.intervals, resumeDelayMs: 60_000 };
    await show({ ...services, funding, intervals });
    const input = container.querySelector<HTMLInputElement>("#fund-amount");
    if (input === null) throw new Error("no amount field");
    input.value = "200";
    await settle(() => {
      input.form?.requestSubmit();
    });
    await settle();
    await settle(() => {
      container.querySelector<HTMLButtonElement>("button[data-action=fund-sign]")?.click();
      sign({});
    });
    await settle();
    await settle();
    expect(resultOf("fund-timeout")).not.toBeNull();
    expect(container.querySelector("button[data-action=fund-cancel]")).toBeNull();
    expect(calls.filter((call) => call === "waitForFunding")).toHaveLength(1);
  });
});

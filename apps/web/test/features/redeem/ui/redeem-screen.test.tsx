// @vitest-environment jsdom
import { formatCkb, formatVoucherCode, SHANNONS_PER_CKB, VOUCHER_BYTES } from "@payasyouask/core";
import axe from "axe-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatCkbShort } from "#src/shared/lib/format-ckb-short.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { en } from "#src/shared/i18n/messages/en.ts";
import type { NodeStatus } from "#src/shared/node/node-runtime.ts";
import { createPendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { createRedeemSetup, type RedeemSetup } from "#src/features/redeem/redeem-setup.ts";
import type {
  SetupNextAction,
  SetupRefusalCode,
  SetupState,
  SetupStepId,
} from "#src/features/redeem/setup-state.ts";
import type { SetupRecord } from "#src/shared/node/setup-record.ts";
import { RedeemScreen, type RedeemServices } from "#src/features/redeem/ui/redeem-screen.tsx";

const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index * 5));
const CHANNEL_ID = `0x${"cd".repeat(32)}`;
const AMOUNT_SHANNONS = 150n * SHANNONS_PER_CKB;
const TRANSFER = { amountShannons: AMOUNT_SHANNONS, isRateSimulated: true };
const READY_STATUS: NodeStatus = { phase: "ready", channels: [] };
const SERIOUS = new Set(["serious", "critical"]);

let container: HTMLDivElement;
let root: Root;

function fixedSetup(state: SetupState) {
  const calls: string[] = [];
  const setup: RedeemSetup = {
    getState: () => state,
    subscribe: () => () => undefined,
    resume: () => {
      calls.push("resume");
      return Promise.resolve();
    },
    start: (code) => {
      calls.push(`start ${code}`);
      return Promise.resolve();
    },
    retry: () => {
      calls.push("retry");
      return Promise.resolve();
    },
    discard: () => {
      calls.push("discard");
      return Promise.resolve();
    },
    withdrawPart: () => {
      calls.push("withdrawPart");
      return Promise.resolve();
    },
    stop: () => undefined,
  };
  return { setup, calls };
}

function servicesFor(
  setup: RedeemSetup,
  status: NodeStatus = READY_STATUS,
  pending = createPendingVoucher(),
): RedeemServices {
  return {
    setup,
    runtime: { getStatus: () => status, subscribe: () => () => undefined },
    pending,
  };
}

async function settle(run: () => void = () => undefined): Promise<void> {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function show(services: RedeemServices): Promise<void> {
  await settle(() => {
    root.render(
      <I18nProvider>
        <RedeemScreen services={services} />
      </I18nProvider>,
    );
  });
}

const resultOf = (state: string): HTMLElement | null =>
  container.querySelector(`[data-state="${state}"]`);
const codeField = (): HTMLInputElement | null =>
  container.querySelector<HTMLInputElement>("input[name=code]");
const actionButton = (action: "retry" | "discard"): HTMLButtonElement | null =>
  container.querySelector<HTMLButtonElement>(`button[data-action=${action}]`);

// Idle until a code is entered, then working (the form goes away), then the given state.
function scriptedSetup(after: SetupState): RedeemSetup {
  let state: SetupState = { kind: "idle" };
  const listeners = new Set<() => void>();
  const { setup } = fixedSetup(state);
  return {
    ...setup,
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start: () => {
      const publish = (next: SetupState): void => {
        state = next;
        for (const listener of listeners) listener();
      };
      publish({ kind: "working", step: "code", isWaitingForNode: false });
      return new Promise((resolve) => {
        setTimeout(() => {
          publish(after);
          resolve();
        }, 0);
      });
    },
  };
}

async function submitCode(code: string): Promise<void> {
  const field = codeField();
  if (field === null) throw new Error("no code field");
  field.value = code;
  await settle(() => {
    field.form?.requestSubmit();
  });
  await settle();
}

const stepItem = (step: SetupStepId): HTMLElement | null =>
  container.querySelector(`li[data-step="${step}"]`);

async function seriousViolations(): Promise<readonly string[]> {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return results.violations
    .filter((violation) => SERIOUS.has(violation.impact ?? ""))
    .map((violation) => violation.id);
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

describe("redeem screen: entering a code", () => {
  it("shows the form and no steps before a setup starts, and resumes saved progress", async () => {
    const { setup, calls } = fixedSetup({ kind: "idle" });
    await show(servicesFor(setup));
    expect(codeField()).not.toBeNull();
    expect(container.querySelector("ol")).toBeNull();
    expect(calls).toEqual(["resume"]);
    expect(document.title).toBe("Redeem a voucher - PayAsYouAsk");
  });

  it("fills in the code of an opened gift link and takes it only once", async () => {
    const pending = createPendingVoucher();
    pending.set(CODE);
    const { setup } = fixedSetup({ kind: "idle" });
    await show(servicesFor(setup, READY_STATUS, pending));
    expect(codeField()?.value).toBe(CODE);
    expect(pending.take()).toBeUndefined();
  });

  it("starts the setup with the typed code", async () => {
    const { setup, calls } = fixedSetup({ kind: "idle" });
    await show(servicesFor(setup));
    const field = codeField();
    if (field === null) throw new Error("no code field");
    field.value = CODE;
    await settle(() => {
      field.form?.requestSubmit();
    });
    expect(calls).toContain(`start ${CODE}`);
  });

  it("keeps the code out of page translation", async () => {
    const { setup } = fixedSetup({ kind: "idle" });
    await show(servicesFor(setup));
    expect(codeField()?.getAttribute("translate")).toBe("no");
  });
});

describe("redeem screen: steps", () => {
  it("shows each step with its explanation and estimate, and marks the current one in words", async () => {
    const { setup } = fixedSetup({
      kind: "working",
      step: "transfer",
      isWaitingForNode: false,
      transfer: TRANSFER,
    });
    await show(servicesFor(setup));
    for (const step of ["code", "transfer", "channel", "ready"] as const) {
      const item = stepItem(step);
      expect(item?.textContent).toContain(en[`redeem.step.${step}.title`]);
      expect(item?.textContent).toContain(en[`redeem.step.${step}.detail`]);
      expect(item?.textContent).toContain(en[`redeem.step.${step}.estimate`]);
    }
    expect(stepItem("code")?.getAttribute("data-step-status")).toBe("done");
    expect(stepItem("code")?.textContent).toContain("Done");
    expect(stepItem("transfer")?.getAttribute("aria-current")).toBe("step");
    expect(stepItem("transfer")?.textContent).toContain("In progress");
    expect(stepItem("channel")?.textContent).toContain("Next");
    expect(codeField()).toBeNull();
  });

  it("shows the amount as on its way before ready, never in your channel", async () => {
    const { setup } = fixedSetup({
      kind: "working",
      step: "channel",
      isWaitingForNode: false,
      transfer: TRANSFER,
    });
    await show(servicesFor(setup));
    const working = resultOf("working");
    expect(working?.getAttribute("role")).toBe("status");
    expect(working?.textContent).toContain(`${formatCkb(AMOUNT_SHANNONS)} on its way`);
    expect(working?.textContent).toContain(en["redeem.working.channel"]);
    expect(working?.textContent).toContain(en["redeem.rateSimulated"]);
    expect(working?.textContent).not.toContain("is in your channel");
    expect(container.querySelector("[data-amount=in-your-channel]")).toBeNull();
  });

  it("says it waits for the node", async () => {
    const { setup } = fixedSetup({ kind: "working", step: "code", isWaitingForNode: true });
    await show(servicesFor(setup));
    expect(resultOf("working")?.textContent).toContain(en["redeem.waitingForNode"]);
  });

  it("shows the balance in your channel once ready, with the form for another voucher", async () => {
    const { setup } = fixedSetup({
      kind: "ready",
      channelId: CHANNEL_ID,
      balanceShannons: 149n * SHANNONS_PER_CKB,
      transfer: TRANSFER,
    });
    await show(servicesFor(setup));
    const ready = resultOf("ready");
    expect(ready?.getAttribute("role")).toBe("status");
    expect(ready?.textContent).toContain(
      `${formatCkbShort(149n * SHANNONS_PER_CKB)} is in your channel`,
    );
    expect(container.textContent).not.toContain("on its way.");
    expect(
      [...container.querySelectorAll("li")].map((item) => item.getAttribute("data-step-status")),
    ).toEqual(["done", "done", "done", "done"]);
    expect(codeField()).not.toBeNull();
  });

  it("links to chat while the setup runs, so the app stays usable", async () => {
    const { setup } = fixedSetup({ kind: "unknown", step: "transfer", transfer: TRANSFER });
    await show(servicesFor(setup));
    const link = container.querySelector<HTMLAnchorElement>("a[href='#/chat']");
    expect(link?.textContent).toBe(en["redeem.chatLink"]);
  });

  it("shows a paused tab as paused, not failed", async () => {
    const { setup } = fixedSetup({
      kind: "working",
      step: "channel",
      isWaitingForNode: false,
      transfer: TRANSFER,
    });
    await show(servicesFor(setup, { phase: "paused", channels: [] }));
    const paused = resultOf("paused");
    expect(paused?.textContent).toBe(en["redeem.paused"]);
    expect(paused?.getAttribute("role")).toBe("status");
    expect(resultOf("refused")).toBeNull();
  });
});

describe("redeem screen: we can't confirm yet", () => {
  it.each(["transfer", "channel"] as const)(
    "shows %s-unknown as not confirmed yet, never failed, and offers to start again",
    async (step) => {
      const { setup, calls } = fixedSetup({ kind: "unknown", step, transfer: TRANSFER });
      await show(servicesFor(setup));
      const unknown = resultOf(`${step}-unknown`);
      expect(unknown?.textContent).toContain(en[`redeem.${step}-unknown`]);
      expect(unknown?.textContent).toContain("We can't confirm yet");
      expect(unknown?.textContent).toContain(en["redeem.discardNote"]);
      expect(unknown?.getAttribute("role")).toBe("alert");
      expect(stepItem(step)?.getAttribute("data-step-status")).toBe("current");
      expect(actionButton("retry")).toBeNull();
      const discard = actionButton("discard");
      expect(discard?.textContent).toBe(en["redeem.discard"]);
      await settle(() => {
        discard?.click();
      });
      expect(calls).toContain("discard");
    },
  );
});

describe("redeem screen: each failure has its own message", () => {
  const CASES: readonly [SetupRefusalCode, SetupStepId, SetupNextAction, boolean][] = [
    ["VOUCHER_USED", "code", "form", false],
    ["VOUCHER_UNKNOWN", "code", "form", false],
    ["VOUCHER_EXPIRED", "code", "form", false],
    ["VOUCHER_FORMAT_INVALID", "code", "form", false],
    ["VOUCHER_CHECKSUM_INVALID", "code", "form", false],
    ["ADDRESS_INVALID", "code", "form", false],
    ["ADDRESS_NETWORK_MISMATCH", "code", "form", false],
    ["RATE_UNAVAILABLE", "code", "form", false],
    ["TRANSFER_UNAVAILABLE", "code", "form", false],
    ["RESELLER_UNAVAILABLE", "code", "form", false],
    ["RESELLER_NOT_CONFIGURED", "code", "form", false],
    ["RESELLER_PUBKEY_INVALID", "code", "form", false],
    ["RESELLER_ADDRESS_NOT_WSS", "code", "form", false],
    ["SETUP_IN_PROGRESS", "code", "retry", true],
    ["SETUP_STOPPED_OPEN_PENDING", "code", "retry", false],
    ["SETUP_STOPPED_TRANSFER_PENDING", "code", "retry", false],
    ["SETUP_NODE_UNSUPPORTED", "code", "none", false],
    ["SETUP_NODE_STOPPED", "channel", "none", false],
    ["SETUP_INTERRUPTED", "transfer", "retry", true],
    ["TRANSFER_REJECTED", "transfer", "none", true],
    ["SETUP_FUNDS_NOT_ARRIVED", "channel", "retry", true],
    ["RESELLER_NODE_UNREACHABLE", "channel", "retry", true],
    ["CHANNEL_OPEN_FAILED", "channel", "retry", true],
    ["CHANNEL_OPEN_UNCONFIRMED", "channel", "retry", true],
    ["OPEN_NOT_ONE_WAY", "channel", "none", true],
    ["OPEN_BELOW_MINIMUM", "channel", "none", true],
  ];

  it.each(CASES)(
    "shows %s at the %s step, offering %s (start again: %s)",
    async (code, step, next, canDiscard) => {
      const { setup } = fixedSetup({ kind: "refused", step, code, next, canDiscard });
      await show(servicesFor(setup));
      const refused = resultOf("refused");
      expect(refused?.getAttribute("data-code")).toBe(code);
      expect(refused?.getAttribute("role")).toBe("alert");
      expect(refused?.textContent).toContain(en[`redeem.${code}`]);
      expect(stepItem(step)?.getAttribute("data-step-status")).toBe("stopped");
      expect(stepItem(step)?.textContent).toContain("Stopped");
      // A stopped setup still settling: go on with it, or enter a code again later.
      expect(codeField() !== null).toBe(next === "form" || code.startsWith("SETUP_STOPPED_"));
      expect(actionButton("retry") !== null).toBe(next === "retry");
      expect(actionButton("discard") !== null).toBe(canDiscard);
      expect(refused?.textContent.includes(en["redeem.discardNote"])).toBe(canDiscard);
    },
  );

  it("gives every failure a message of its own", () => {
    const messages = CASES.map(([code]) => en[`redeem.${code}`]);
    expect(new Set(messages).size).toBe(CASES.length);
  });

  it("tries the saved step again from the retry button", async () => {
    const { setup, calls } = fixedSetup({
      kind: "refused",
      step: "channel",
      code: "RESELLER_NODE_UNREACHABLE",
      next: "retry",
      canDiscard: true,
    });
    await show(servicesFor(setup));
    await settle(() => {
      actionButton("retry")?.click();
    });
    expect(calls).toContain("retry");
  });

  it.each(["SETUP_STOPPED_OPEN_PENDING", "SETUP_STOPPED_TRANSFER_PENDING"] as const)(
    "goes on with a stopped setup that is still settling from its own button after %s",
    async (code) => {
      const { setup, calls } = fixedSetup({
        kind: "refused",
        step: "code",
        code,
        next: "retry",
        canDiscard: false,
      });
      await show(servicesFor(setup));
      const goOn = actionButton("retry");
      expect(goOn?.textContent).toBe(en["redeem.goOnWithStopped"]);
      expect(codeField()).not.toBeNull();
      await settle(() => {
        goOn?.click();
      });
      expect(calls).toContain("retry");
    },
  );

  it("tells the user a voucher made to wait is redeemed and its money is on its way", async () => {
    const { setup } = fixedSetup({
      kind: "refused",
      step: "code",
      code: "SETUP_STOPPED_TRANSFER_PENDING",
      next: "retry",
      canDiscard: false,
    });
    await show(servicesFor(setup));
    const text = resultOf("refused")?.textContent ?? "";
    expect(text).toContain("Redeemed: its money is on its way to your wallet's keys");
    expect(text).toContain("enter this code again");
    expect(text).toContain("never twice");
  });

  it("shows an open never listed in time as not confirmed yet, never as failed, with a retry", async () => {
    const { setup, calls } = fixedSetup({
      kind: "refused",
      step: "channel",
      code: "CHANNEL_OPEN_UNCONFIRMED",
      next: "retry",
      canDiscard: true,
    });
    await show(servicesFor(setup));
    const text = resultOf("refused")?.textContent ?? "";
    expect(text).toContain("We can't confirm yet");
    expect(text).not.toContain("could not be opened");
    expect(text).toContain("takes it over instead of opening another");
    await settle(() => {
      actionButton("retry")?.click();
    });
    expect(calls).toContain("retry");
  });

  it("stops a setup in progress from its button", async () => {
    const { setup, calls } = fixedSetup({
      kind: "refused",
      step: "code",
      code: "SETUP_IN_PROGRESS",
      next: "retry",
      canDiscard: true,
    });
    await show(servicesFor(setup));
    await settle(() => {
      actionButton("discard")?.click();
    });
    expect(calls).toContain("discard");
  });

  it.each(["RESELLER_UNAVAILABLE", "RATE_UNAVAILABLE", "TRANSFER_UNAVAILABLE"] as const)(
    "keeps the typed code in the field after %s, which says to try it again",
    async (code) => {
      const scripted = scriptedSetup({
        kind: "refused",
        step: "code",
        code,
        next: "form",
        canDiscard: false,
      });
      await show(servicesFor(scripted));
      await submitCode(CODE);
      expect(resultOf("refused")?.getAttribute("data-code")).toBe(code);
      expect(codeField()?.value).toBe(CODE);
    },
  );

  it("empties the field after a refusal that asks to check the code", async () => {
    const scripted = scriptedSetup({
      kind: "refused",
      step: "code",
      code: "VOUCHER_USED",
      next: "form",
      canDiscard: false,
    });
    await show(servicesFor(scripted));
    await submitCode(CODE);
    expect(codeField()?.value).toBe("");
  });
});

describe("redeem screen: a withdrawal of part of the channel", () => {
  const withdrawal = { amountShannons: 1n, address: "ckt1q", phase: "closing" } as const;

  it("says a withdrawal is under way instead of showing its steps or the form", async () => {
    const { setup } = fixedSetup({
      kind: "working",
      step: "channel",
      isWaitingForNode: false,
      transfer: TRANSFER,
      withdrawal,
    });
    await show(servicesFor(setup));
    expect(container.querySelector("[data-state=withdrawing]")?.textContent).toBe(
      en["redeem.withdrawing"],
    );
    expect(container.querySelector("[data-step]")).toBeNull();
    expect(container.querySelector("#redeem-voucher-code")).toBeNull();
  });

  it("shows the form once the withdrawal is done, never calling it a redemption", async () => {
    const { setup } = fixedSetup({
      kind: "ready",
      channelId: CHANNEL_ID,
      transfer: TRANSFER,
      withdrawal,
    });
    await show(servicesFor(setup));
    expect(container.querySelector("#redeem-voucher-code")).not.toBeNull();
    expect(container.textContent).not.toContain("Redeemed");
  });
});

describe("redeem screen: reopened during setup", () => {
  it("shows the saved step on mount, without the form", async () => {
    const record: SetupRecord = {
      step: "transfer",
      txHash: `0x${"ab".repeat(32)}`,
      amountShannons: AMOUNT_SHANNONS,
      reserveShannons: 100n * SHANNONS_PER_CKB,
      valueUsdCents: 100n,
      isRateSimulated: false,
      resellerPubkey: `02${"aa".repeat(32)}`,
      resellerAddress: "/dns4/reseller.example/tcp/443/wss/p2p/QmPeer",
      startedAtMs: 1,
    };
    const unused = (): never => {
      throw new Error("not used in this test");
    };
    const setup = createRedeemSetup({
      reseller: unused,
      node: { getStatus: () => READY_STATUS, subscribe: () => () => undefined },
      channelOps: unused,
      rememberChannel: unused,
      store: {
        load: unused,
        loadSetup: () => Promise.resolve(record),
        saveSetup: unused,
        clearSetup: unused,
      },
      chain: {
        address: unused,
        onChainShannons: unused,
        lockScript: unused,
        signSend: unused,
        broadcast: unused,
        // Never answers, so the screen stays at the transfer step.
        readTxStatus: () => new Promise(() => undefined),
      },
      intervals: {
        pollIntervalMs: 1,
        transferTimeoutMs: 60_000,
        fundsTimeoutMs: 0,
        channelTimeoutMs: 0,
        resumeDelayMs: 0,
        openSettleMs: 0,
        transferSettleMs: 600_000,
      },
      nowMs: () => 0,
    });
    await show(servicesFor(setup));
    await settle();
    expect(resultOf("working")?.textContent).toContain(en["redeem.working.transfer"]);
    expect(stepItem("transfer")?.getAttribute("aria-current")).toBe("step");
    expect(codeField()).toBeNull();
    setup.stop();
  });
});

describe("redeem screen: accessibility (axe, serious and critical)", () => {
  it.each<[string, SetupState]>([
    ["the form", { kind: "idle" }],
    [
      "a running step",
      { kind: "working", step: "channel", isWaitingForNode: false, transfer: TRANSFER },
    ],
    [
      "a failure with a retry",
      {
        kind: "refused",
        step: "channel",
        code: "CHANNEL_OPEN_FAILED",
        next: "retry",
        canDiscard: true,
      },
    ],
    ["ready", { kind: "ready", channelId: CHANNEL_ID, balanceShannons: 1n, transfer: TRANSFER }],
    ["a setup it cannot confirm yet", { kind: "unknown", step: "channel", transfer: TRANSFER }],
  ])("finds none on %s", async (_case, state) => {
    const { setup } = fixedSetup(state);
    await show(servicesFor(setup));
    expect(await seriousViolations()).toEqual([]);
  });
});

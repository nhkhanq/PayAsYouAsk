import { mintF402Token, NO_SPENDING_LIMITS, type SpendingLimits } from "@payasyouask/core";
import type { LifecyclePayResult, PaymentOutcome, PaymentResult } from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { WaitResult } from "#src/shared/payments/payment.ts";
import type { TaggedSpend } from "#src/shared/spending/spending-store.ts";
import type { ToolQuote, ToolReply } from "#src/features/tools/tool-client.ts";
import { createToolRunner, isToolBusy, type ToolRunPorts } from "#src/features/tools/tool-run.ts";
import { PERSONAL, type Workspace } from "#src/features/workspaces/workspace.ts";

const NOW_MS = 1_800_000_000_000;
const HASH = `0x${"12".repeat(32)}`;
const PREIMAGE = `0x${"34".repeat(32)}`;
const TOKEN = mintF402Token({
  tokenId: new Uint8Array(16).fill(7),
  f402RootKey: new Uint8Array(32).fill(1),
  paymentHash: new Uint8Array(32).fill(0x12),
  model: "fetch-page",
  outputCapTokens: 0,
  priceShannons: 10_000_000n,
  expiresAtMs: NOW_MS + 600_000,
});
const QUOTE: ToolQuote = {
  name: "fetch-page",
  priceUsdMicros: 1000n,
  priceShannons: 10_000_000n,
  feeShannons: 1_000_000n,
  validUntilMs: NOW_MS + 60_000,
};
const CHALLENGE = {
  token: TOKEN,
  invoice: "fibt1tool",
  priceShannons: QUOTE.priceShannons,
  feeShannons: QUOTE.feeShannons,
  validUntilMs: NOW_MS + 60_000,
};
const WORKSPACE: Workspace = { ...PERSONAL, id: "ws-1", name: "Crypto" };

const payment = (status: PaymentResult["status"]): PaymentResult => ({
  payment_hash: HASH,
  payment_preimage: status === "Success" ? PREIMAGE : undefined,
  status,
  created_at: 0n,
  last_updated_at: 0n,
  failed_error: undefined,
  fee: status === "Success" ? 50_000n : 0n,
});
const REACHED: PaymentOutcome = {
  outcome: "reached",
  lastObserved: payment("Success"),
  paymentHash: HASH,
};
const FAILED: PaymentOutcome = {
  outcome: "failed",
  lastObserved: payment("Failed"),
  paymentHash: HASH,
};
const STALLED: PaymentOutcome = {
  outcome: "timeout",
  lastObserved: payment("Inflight"),
  paymentHash: HASH,
};

type Options = {
  readonly first?: ToolReply;
  readonly paid?: readonly ToolReply[];
  readonly payResult?: LifecyclePayResult;
  readonly waits?: readonly WaitResult[];
  readonly limits?: SpendingLimits;
  readonly spends?: readonly TaggedSpend[];
  readonly workspace?: Workspace;
  readonly balance?: bigint;
};

function harness(options: Options = {}) {
  const calls = { unpaid: [] as string[], paid: [] as string[], pay: 0, wait: [] as string[] };
  const spending = { limits: options.limits ?? NO_SPENDING_LIMITS, spends: options.spends ?? [] };
  const paid = [...(options.paid ?? [{ output: { text: "page" }, paymentHash: HASH }])];
  const waits = [...(options.waits ?? [])];
  const ports: ToolRunPorts = {
    servicePubkey: `02${"bb".repeat(32)}`,
    call: (request) => {
      if (request.authorization === undefined) {
        calls.unpaid.push(request.body);
        return Promise.resolve(options.first ?? { challenge: CHALLENGE });
      }
      calls.paid.push(`${request.authorization} ${request.body}`);
      return Promise.resolve(paid.shift() ?? { unavailable: true });
    },
    pay: () => {
      calls.pay += 1;
      return Promise.resolve(options.payResult ?? REACHED);
    },
    waitForPayment: (hash) => {
      calls.wait.push(hash);
      return Promise.resolve(waits.shift() ?? STALLED);
    },
    readBalanceShannons: () => Promise.resolve(options.balance ?? 100_000_000_000n),
    spending: {
      load: () => spending,
      saveLimits: () => true,
      recordSpend: (spend) => {
        spending.spends = [...spending.spends.filter(({ id }) => id !== spend.id), spend];
        return true;
      },
      forgetSpend: (id) => {
        spending.spends = spending.spends.filter((spend) => spend.id !== id);
        return true;
      },
    },
    workspace: () => options.workspace ?? PERSONAL,
    isChatBusy: () => false,
    nowMs: () => NOW_MS,
    newId: () => "tool-1",
    sleep: () => Promise.resolve(),
    runAttempts: 2,
    runRetryMs: 0,
  };
  return { runner: createToolRunner(ports), calls, spending };
}

const INPUT = { url: "https://example.com/" };

describe("paid tool uses", () => {
  it("pays the quoted invoice, then runs the tool with the paid token and the same body", async () => {
    const { runner, calls, spending } = harness({ workspace: WORKSPACE });
    await runner.run(QUOTE, INPUT);
    const state = runner.getState();
    expect(state.status).toBe("done");
    expect(state.output).toEqual({ text: "page" });
    expect(state.receipt?.paymentHash).toBe(HASH);
    expect(state.receipt?.feeShannons).toBe(50_000n);
    expect(calls.unpaid).toEqual([JSON.stringify(INPUT)]);
    expect(calls.paid).toHaveLength(1);
    expect(calls.paid[0]?.startsWith(`F402 ${TOKEN}:`)).toBe(true);
    expect(calls.paid[0]?.endsWith(JSON.stringify(INPUT))).toBe(true);
    expect(spending.spends).toEqual([
      {
        id: "tool-1",
        model: "fetch-page",
        totalShannons: QUOTE.priceShannons + 50_000n,
        atMs: NOW_MS,
        isConfirmed: true,
        workspaceId: "ws-1",
      },
    ]);
  });

  it("charges nothing for an input the service refuses", async () => {
    const { runner, calls, spending } = harness({
      first: { refuse: "URL_NOT_ALLOWED", message: "Not charged." },
    });
    await runner.run(QUOTE, INPUT);
    expect(runner.getState()).toMatchObject({ status: "refused", refusal: "URL_NOT_ALLOWED" });
    expect(calls.pay).toBe(0);
    expect(spending.spends).toEqual([]);
  });

  it("pays nothing when the invoice asks more than the price shown", async () => {
    const { runner, calls } = harness({
      first: { challenge: { ...CHALLENGE, priceShannons: QUOTE.priceShannons + 1n } },
    });
    await runner.run(QUOTE, INPUT);
    expect(runner.getState().status).toBe("price-changed");
    expect(calls.pay).toBe(0);
  });

  it("counts against the global limits and the workspace's budget before paying", async () => {
    const total = QUOTE.priceShannons + QUOTE.feeShannons;
    const global = harness({ limits: { dailyShannons: total - 1n, perModelShannons: new Map() } });
    await global.runner.run(QUOTE, INPUT);
    expect(global.runner.getState().limit).toBe("DAILY_LIMIT_REACHED");
    expect(global.calls.pay).toBe(0);

    const spent: TaggedSpend = {
      id: "earlier",
      model: "chat",
      totalShannons: 1n,
      atMs: NOW_MS - 1,
      isConfirmed: true,
      workspaceId: "ws-1",
    };
    const budget = harness({
      workspace: { ...WORKSPACE, dailyBudgetShannons: total },
      spends: [spent],
    });
    await budget.runner.run(QUOTE, INPUT);
    expect(budget.runner.getState().limit).toBe("WORKSPACE_BUDGET_REACHED");
    expect(budget.calls.pay).toBe(0);
  });

  it("forgets the spend of a payment the node reports failed", async () => {
    const { runner, spending, calls } = harness({ payResult: FAILED });
    await runner.run(QUOTE, INPUT);
    expect(runner.getState().status).toBe("not-paid");
    expect(spending.spends).toEqual([]);
    expect(calls.paid).toEqual([]);
  });

  it("keeps a timed-out payment as can't confirm yet and only polls the same one again", async () => {
    const { runner, calls, spending } = harness({ payResult: STALLED, waits: [REACHED] });
    await runner.run(QUOTE, INPUT);
    expect(runner.getState().status).toBe("unknown");
    expect(isToolBusy(runner.getState())).toBe(true);
    expect(runner.reset()).toBe(false);
    expect(spending.spends).toHaveLength(1);
    await runner.checkAgain();
    expect(calls.wait).toEqual([HASH]);
    expect(calls.unpaid).toHaveLength(1);
    expect(calls.pay).toBe(1);
    expect(runner.getState().status).toBe("done");
  });

  it("runs a paid call again with the same token when the tool could not run", async () => {
    const { runner, calls } = harness({
      paid: [
        { unavailable: true },
        { unavailable: true },
        { output: { ok: 1 }, paymentHash: HASH },
      ],
    });
    await runner.run(QUOTE, INPUT);
    expect(runner.getState().status).toBe("run-again");
    await runner.checkAgain();
    expect(runner.getState().status).toBe("done");
    expect(new Set(calls.paid).size).toBe(1);
    expect(calls.pay).toBe(1);
  });

  it("refuses a second use while one is not settled", async () => {
    const { runner, calls } = harness({ payResult: STALLED });
    await runner.run(QUOTE, INPUT);
    await runner.run(QUOTE, INPUT);
    expect(calls.unpaid).toHaveLength(1);
  });
});

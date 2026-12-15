// One paid tool use at a time, as a chat message is paid: asked for an invoice, checked against the
// shown price and the limits, counted as spent, paid by the user's node, then run with the paid
// token. A timeout is "can't confirm yet": only the same invoice is ever paid again, and only when
// the node never reported it.
import {
  checkSpendingLimits,
  formatF402Authorization,
  hasSpendingLimit,
  readF402TokenPaymentHash,
  spentTodayShannons,
} from "@payasyouask/core";
import type { LifecyclePayResult } from "@payasyouask/fiber";
import type { ChatSessionPorts } from "#src/features/chat/chat-session.ts";
import {
  MAX_FEE_RATE_PER_THOUSAND,
  type Receipt,
  type SpendingRefusal,
  type WaitResult,
} from "#src/shared/payments/payment.ts";
import type { ChatChallenge } from "#src/shared/api/service-client.ts";
import type { SpendingStore, TaggedSpend } from "#src/shared/payments/spending-store.ts";
import type {
  ToolName,
  ToolOutput,
  ToolQuote,
  ToolReply,
} from "#src/features/tools/tool-client.ts";
import { isPersonal, type Workspace } from "#src/features/workspaces/workspace.ts";

export type ToolStatus =
  | "idle"
  | "asking"
  | "paying"
  | "unknown"
  | "not-paid"
  | "refused"
  | "price-changed"
  | "limit-reached"
  | "no-funds"
  | "running"
  | "run-again"
  | "paid-refused"
  | "done";

export type ToolRunState = {
  readonly status: ToolStatus;
  readonly tool?: ToolName;
  readonly receipt?: Receipt;
  readonly output?: ToolOutput;
  readonly refusal?: string;
  readonly limit?: SpendingRefusal;
};

export type ToolRunPorts = {
  readonly servicePubkey: string | undefined;
  readonly call: (request: {
    readonly name: ToolName;
    readonly body: string;
    readonly idempotencyKey: string;
    readonly authorization?: string;
  }) => Promise<ToolReply>;
  readonly pay: ChatSessionPorts["pay"];
  readonly waitForPayment: ChatSessionPorts["waitForPayment"];
  readonly readBalanceShannons: () => Promise<bigint | undefined>;
  readonly spending: SpendingStore;
  readonly workspace: () => Workspace;
  /** A chat message is being paid: one payment at a time from this page. */
  readonly isChatBusy: () => boolean;
  readonly nowMs: () => number;
  readonly newId: () => string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly runAttempts: number;
  readonly runRetryMs: number;
};

export type ToolRunner = {
  readonly getState: () => ToolRunState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly run: (quote: ToolQuote, input: Readonly<Record<string, string>>) => Promise<void>;
  /** Polls the same payment, or runs the paid call again; never asks for a second invoice. */
  readonly checkAgain: () => Promise<void>;
  /** Clears a settled use; refused while one is being paid or run. */
  readonly reset: () => boolean;
};

type Pending = {
  readonly id: string;
  readonly quote: ToolQuote;
  readonly body: string;
  readonly challenge: ChatChallenge;
  readonly paymentHash: string;
  readonly workspaceId?: string;
  readonly askedAtMs: number;
  readonly isObserved?: true;
  readonly preimageHex?: string;
  readonly receipt?: Receipt;
};

const IN_FLIGHT: ReadonlySet<ToolStatus> = new Set<ToolStatus>(["asking", "paying", "running"]);
const UNSETTLED: ReadonlySet<ToolStatus> = new Set<ToolStatus>(["unknown", "run-again"]);

export function createToolRunner(ports: ToolRunPorts): ToolRunner {
  const listeners = new Set<() => void>();
  let state: ToolRunState = { status: "idle" };
  let pending: Pending | undefined;
  let isWorking = false;

  const set = (next: ToolRunState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const update = (change: Partial<ToolRunState>): void => {
    set({ ...state, ...change });
  };

  function limitOf(name: ToolName, nextShannons: bigint, workspace: Workspace | undefined) {
    const spending = ports.spending.load();
    if (spending === undefined) return "SPENDING_UNREADABLE" as const;
    const check = checkSpendingLimits({
      ...spending,
      model: name,
      nextShannons,
      nowMs: ports.nowMs(),
    });
    if ("refuse" in check) return check.refuse;
    const budget = workspace?.dailyBudgetShannons;
    if (workspace === undefined || budget === undefined) return undefined;
    const own = spending.spends.filter((spend) => spend.workspaceId === workspace.id);
    return spentTodayShannons(own, ports.nowMs()) + nextShannons > budget
      ? ("WORKSPACE_BUDGET_REACHED" as const)
      : undefined;
  }

  function spendOf(record: Pending, totalShannons: bigint, isConfirmed: boolean): TaggedSpend {
    return {
      id: record.id,
      model: record.quote.name,
      totalShannons,
      atMs: record.askedAtMs,
      isConfirmed,
      ...(record.workspaceId === undefined ? {} : { workspaceId: record.workspaceId }),
    };
  }

  async function runPaid(record: Pending): Promise<void> {
    if (record.preimageHex === undefined) return;
    const authorization = formatF402Authorization({
      token: record.challenge.token,
      preimageHex: record.preimageHex,
    });
    for (let attempt = 1; ; attempt += 1) {
      update({ status: "running" });
      const reply = await ports.call({
        name: record.quote.name,
        body: record.body,
        idempotencyKey: record.id,
        authorization,
      });
      if ("output" in reply) {
        pending = undefined;
        update({ status: "done", output: reply.output });
        return;
      }
      if ("refuse" in reply) {
        pending = undefined;
        update({ status: "paid-refused", refusal: reply.refuse });
        return;
      }
      // Paid and not run: the service released the token, so the same payment asks again.
      update({ status: "run-again" });
      if (attempt >= ports.runAttempts) return;
      await ports.sleep(ports.runRetryMs);
    }
  }

  async function settle(record: Pending, result: LifecyclePayResult | WaitResult): Promise<void> {
    if ("refuse" in result) {
      ports.spending.forgetSpend(record.id);
      pending = undefined;
      update({ status: "refused", refusal: result.refuse });
      return;
    }
    if ("wait" in result) {
      update({ status: "unknown" });
      return;
    }
    const observed = result.lastObserved;
    const seen: Pending =
      observed === undefined && record.isObserved !== true
        ? record
        : { ...record, isObserved: true };
    pending = seen;
    if (result.outcome === "failed") {
      ports.spending.forgetSpend(record.id);
      pending = undefined;
      update({ status: "not-paid" });
      return;
    }
    const preimageHex = observed?.payment_preimage;
    if (result.outcome === "timeout" || observed === undefined || preimageHex === undefined) {
      update({ status: "unknown" });
      return;
    }
    const receipt: Receipt = {
      priceUsdMicros: record.quote.priceUsdMicros,
      priceShannons: record.challenge.priceShannons,
      feeShannons: observed.fee,
      paymentHash: result.paymentHash,
      paidAtMs: ports.nowMs(),
    };
    ports.spending.recordSpend(
      spendOf(record, record.challenge.priceShannons + observed.fee, true),
    );
    const paid: Pending = { ...seen, preimageHex, receipt };
    pending = paid;
    update({ status: "running", receipt });
    await runPaid(paid);
  }

  async function pay(record: Pending): Promise<void> {
    const servicePubkey = ports.servicePubkey;
    if (servicePubkey === undefined) return;
    update({ status: "paying" });
    let result: LifecyclePayResult;
    try {
      result = await ports.pay(
        {
          invoice: record.challenge.invoice,
          quote: {
            amountShannons: record.challenge.priceShannons,
            payeePublicKey: servicePubkey,
            currency: "Fibt",
            routingFeeShannons: record.challenge.feeShannons,
          },
          maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND,
        },
        () => undefined,
      );
    } catch {
      // The send may have gone out: kept as can't confirm yet; only this invoice is tried again.
      update({ status: "unknown" });
      return;
    }
    await settle(record, result);
  }

  async function start(quote: ToolQuote, input: Readonly<Record<string, string>>): Promise<void> {
    if (ports.isChatBusy() || ports.servicePubkey === undefined) return;
    const opened = ports.workspace();
    const workspace = isPersonal(opened) ? undefined : opened;
    const id = ports.newId();
    const body = JSON.stringify(input);
    set({ status: "asking", tool: quote.name });
    const reply = await ports.call({ name: quote.name, body, idempotencyKey: id });
    if (!("challenge" in reply)) {
      const refusal = "refuse" in reply ? reply.refuse : "SERVICE_UNAVAILABLE";
      update({ status: "refused", refusal });
      return;
    }
    const { challenge } = reply;
    const paymentHash = readF402TokenPaymentHash(challenge.token);
    if (paymentHash === undefined) {
      update({ status: "refused", refusal: "TOKEN_MALFORMED" });
      return;
    }
    if (
      challenge.priceShannons > quote.priceShannons ||
      challenge.feeShannons > quote.feeShannons
    ) {
      update({ status: "price-changed" });
      return;
    }
    const total = challenge.priceShannons + challenge.feeShannons;
    const limit = limitOf(quote.name, total, workspace);
    if (limit !== undefined) {
      update({ status: "limit-reached", limit });
      return;
    }
    const balance = await ports.readBalanceShannons().catch(() => undefined);
    if (balance !== undefined && balance < total) {
      update({ status: "no-funds" });
      return;
    }
    const record: Pending = {
      id,
      quote,
      body,
      challenge,
      paymentHash,
      askedAtMs: ports.nowMs(),
      ...(workspace === undefined ? {} : { workspaceId: workspace.id }),
    };
    // Counted as spent before paying, so an unconfirmed payment still counts against a limit.
    const limits = ports.spending.load()?.limits;
    if (!ports.spending.recordSpend(spendOf(record, total, false))) {
      if (limits === undefined || hasSpendingLimit(limits)) {
        update({ status: "refused", refusal: "STORE_UNAVAILABLE" });
        return;
      }
    }
    pending = record;
    await pay(record);
  }

  async function resume(): Promise<void> {
    const record = pending;
    if (record === undefined) return;
    if (record.preimageHex !== undefined) {
      await runPaid(record);
      return;
    }
    update({ status: "paying" });
    const polled = await ports.waitForPayment(record.paymentHash);
    const isNeverSeen =
      "outcome" in polled &&
      polled.outcome === "timeout" &&
      polled.lastObserved === undefined &&
      record.isObserved !== true;
    const isNotSent = "wait" in polled;
    if (isNeverSeen || isNotSent) {
      await pay(record);
      return;
    }
    await settle(record, polled);
  }

  async function exclusive(work: () => Promise<void>): Promise<void> {
    if (isWorking) return;
    isWorking = true;
    try {
      await work();
    } catch {
      // A node or store error: kept as can't confirm yet, so Check again resumes the same payment.
      if (pending !== undefined) update({ status: "unknown" });
      else if (IN_FLIGHT.has(state.status)) update({ status: "refused", refusal: "UNAVAILABLE" });
    } finally {
      isWorking = false;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    run: (quote, input) =>
      exclusive(async () => {
        if (pending !== undefined) return;
        await start(quote, input);
      }),
    checkAgain: () => exclusive(resume),
    reset() {
      if (isWorking || IN_FLIGHT.has(state.status) || UNSETTLED.has(state.status)) return false;
      pending = undefined;
      set({ status: "idle" });
      return true;
    },
  };
}

/** A paid tool use not settled yet: the page holds its payment until it is. */
export const isToolBusy = (state: ToolRunState): boolean =>
  IN_FLIGHT.has(state.status) || UNSETTLED.has(state.status);

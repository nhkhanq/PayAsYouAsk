// One paid message at a time: quote, 402 challenge, check, save, pay, poll, answer, receipt.
import {
  APP_PROMPT_MAX_BYTES,
  checkSpendingLimits,
  formatL402Authorization,
  hasSpendingLimit,
  PROMPT_MAX_BYTES,
  readL402TokenPaymentHash,
  spentTodayShannons,
  type SpendingLimitRefusalCode,
} from "@payasyouask/core";
import type { Channel, LifecyclePayResult, PaymentOutcome, PayInput } from "@payasyouask/fiber";
import type { PendingChat } from "#src/chat/pending-chat.ts";
import type {
  ChatChallenge,
  ChatLine,
  ChatQuote,
  ChatReply,
  ChatRequest,
  ContentCategory,
  QuotesResult,
} from "#src/chat/service-client.ts";
import {
  baseModelOf,
  DOCUMENT_SUFFIX,
  isAppModel,
  isDocumentModel,
} from "#src/chat/service-client.ts";
import type { SpendingStore, TaggedSpend } from "#src/chat/spending-store.ts";
import {
  isPersonal,
  withContext,
  withoutContext,
  workspaceContext,
  type Workspace,
  type WorkspaceAgent,
} from "#src/workspace/workspace.ts";

// The reseller's fee is a commission above Fiber's default cap of 5 per thousand.
export const MAX_FEE_RATE_PER_THOUSAND = 150n;

export type MessageStatus =
  | "paying"
  | "unknown"
  | "not-yet"
  | "not-paid"
  | "no-funds"
  | "refused"
  | "content-refused"
  | "price-changed"
  | "limit-reached"
  | "answering"
  | "answer-again"
  | "done"
  | "already-answered"
  | "answer-refused";

export type Receipt = {
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  readonly paymentHash: string;
  readonly paidAtMs: number;
};

export type SpendingRefusal =
  SpendingLimitRefusalCode | "SPENDING_UNREADABLE" | "WORKSPACE_BUDGET_REACHED";

export type ChatMessage = {
  readonly id: string;
  readonly model: string;
  readonly prompt: string;
  readonly status: MessageStatus;
  readonly answer: string;
  readonly isSimulated: boolean;
  readonly receipt?: Receipt;
  readonly refusal?: string;
  readonly limit?: SpendingRefusal;
  readonly contentCategory?: ContentCategory;
  /** The answer reached the length one message allows and stops there. */
  readonly isCut?: true;
  /** The workspace it was sent in; absent in Personal. */
  readonly workspaceId?: string;
  /** The workspace agent the message named, whose role went with it. */
  readonly agentName?: string;
};

export type SendOptions = {
  readonly isDocument?: boolean;
  readonly appModel?: string;
  /** A workspace agent the message names: its role goes along, and its model when sold. */
  readonly agent?: WorkspaceAgent;
  /** Sent once past the workspace's daily budget; the global limits still apply. */
  readonly isBudgetWaived?: boolean;
};

export type QuoteView =
  | { readonly kind: "loading" | "unavailable" | "not-configured" }
  | {
      readonly kind: "ready";
      readonly isSimulated: boolean;
      readonly quotes: readonly ChatQuote[];
      readonly model: string;
      readonly quote: ChatQuote;
      /** Each model's long-document variant, apart from the models one can pick. */
      readonly documentQuotes?: readonly ChatQuote[];
      /** The app-building variants the service sells, apart from the models one can pick. */
      readonly appQuotes?: readonly ChatQuote[];
    };

/** What a long document from the picked model costs, if the service sells one. */
export function documentQuoteOf(quote: QuoteView): ChatQuote | undefined {
  if (quote.kind !== "ready") return undefined;
  const name = `${quote.model}${DOCUMENT_SUFFIX}`;
  return quote.documentQuotes?.find((listed) => listed.model === name);
}

export type ChatState = {
  /** The conversation on screen; a new chat gets a new id. */
  readonly chatId: string;
  readonly quote: QuoteView;
  readonly messages: readonly ChatMessage[];
  readonly balanceShannons?: bigint;
  /** A message is not settled: the composer waits, one paid use at a time. */
  readonly hasPending: boolean;
};

export type PendingChatStore = {
  readonly load: () => Promise<PendingChat | undefined>;
  readonly save: (record: PendingChat) => Promise<void>;
  readonly clear: () => Promise<void>;
};

export type ChatIntervals = {
  readonly balancePollMs: number;
  readonly balanceTimeoutMs: number;
  readonly answerRetryMs: number;
  readonly answerAttempts: number;
  /** Floor for every quote refresh, and the wait before asking again after a failed read. */
  readonly quoteRefreshMinMs: number;
  /** How long a payment saved before a reload is polled when the page starts. */
  readonly resumeWaitMs?: number;
};

export type WaitResult = PaymentOutcome | { readonly wait: "NODE_NOT_READY" };

export type ChatSessionPorts = {
  readonly servicePubkey: string | undefined;
  readonly fetchQuotes: () => Promise<QuotesResult>;
  readonly requestChat: (request: ChatRequest) => Promise<ChatReply>;
  readonly pay: (
    input: PayInput,
    onPaymentHash: (paymentHash: string) => void,
  ) => Promise<LifecyclePayResult>;
  readonly waitForPayment: (
    paymentHash: string,
    options?: { readonly timeoutMs?: number },
  ) => Promise<WaitResult>;
  readonly readBalanceShannons: () => Promise<bigint | undefined>;
  readonly store: PendingChatStore;
  readonly spending: SpendingStore;
  readonly nowMs: () => number;
  readonly newMessageId: () => string;
  readonly newChatId?: () => string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly scheduleQuoteRefresh: (run: () => void, delayMs: number) => () => void;
  readonly intervals: ChatIntervals;
  readonly logger?: (line: string) => void;
  /** The open workspace, whose context goes in front of every message; Personal adds none. */
  readonly workspace?: () => Workspace;
};

export type ChatSession = {
  readonly getState: () => ChatState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly start: () => Promise<void>;
  readonly selectModel: (model: string) => void;
  /**
   * A document is sent as the picked model's document variant, when the service sells one. An app
   * step names the app variant it is sent to; it is not sent when that variant is not sold.
   */
  readonly send: (prompt: string, options?: SendOptions) => Promise<void>;
  readonly checkAgain: () => Promise<void>;
  /** Starts an empty chat; refused (false) while a message is not settled. */
  readonly newChat: () => boolean;
  /** Shows a saved chat; refused (false) while a message is not settled. */
  readonly openChat: (chatId: string, messages: readonly ChatMessage[]) => boolean;
  readonly stop: () => void;
};

// A channel whose funding never confirmed holds nothing the user can spend.
export const isChannelReady = (channel: Channel): boolean =>
  channel.state.state_name === "ChannelReady";

export function channelBalanceShannons(channels: readonly Channel[]): bigint {
  return channels.filter(isChannelReady).reduce((sum, channel) => sum + channel.local_balance, 0n);
}

// Service chat invoices expire after 10 minutes; well past that, a saved payment is long expired.
const LONG_EXPIRED_MS = 30 * 60_000;

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "unknown");

const isAboveQuote = (challenge: ChatChallenge, quote: ChatQuote): boolean =>
  challenge.priceShannons > quote.priceShannons || challenge.feeShannons > quote.feeShannons;

function receiptOf(record: PendingChat): Receipt | undefined {
  const { paymentHash, paidFeeShannons, paidAtMs } = record;
  if (paymentHash === undefined || paidFeeShannons === undefined || paidAtMs === undefined) {
    return undefined;
  }
  return {
    priceUsdMicros: record.priceUsdMicros,
    priceShannons: record.priceShannons,
    feeShannons: paidFeeShannons,
    paymentHash,
    paidAtMs,
  };
}

export function createChatSession(ports: ChatSessionPorts): ChatSession {
  const { store, spending, intervals, logger } = ports;
  const newChatId = ports.newChatId ?? (() => crypto.randomUUID());
  const listeners = new Set<() => void>();
  let state: ChatState = {
    chatId: newChatId(),
    quote: ports.servicePubkey === undefined ? { kind: "not-configured" } : { kind: "loading" },
    messages: [],
    hasPending: false,
  };
  let isWorking = false;
  let isStopped = false;
  let cancelRefresh: () => void = () => undefined;

  function setState(next: ChatState): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function updateMessage(id: string, change: Partial<ChatMessage>): void {
    const messages = state.messages.map((message) =>
      message.id === id ? { ...message, ...change } : message,
    );
    setState({ ...state, messages });
  }

  function limitReached(model: string, nextShannons: bigint): SpendingRefusal | undefined {
    const current = spending.load();
    if (current === undefined) return "SPENDING_UNREADABLE";
    const check = checkSpendingLimits({ ...current, model, nextShannons, nowMs: ports.nowMs() });
    return "refuse" in check ? check.refuse : undefined;
  }

  function keepSpend(spend: TaggedSpend): void {
    if (!spending.recordSpend(spend)) logger?.(`spend not saved ${spend.id}`);
  }

  function dropSpend(id: string): void {
    if (!spending.forgetSpend(id)) logger?.(`spend not removed ${id}`);
  }

  async function refreshQuotes(): Promise<void> {
    cancelRefresh();
    const result = await ports.fetchQuotes();
    if (isStopped) return;
    const schedule = (delayMs: number): void => {
      const flooredMs = Math.max(delayMs, intervals.quoteRefreshMinMs);
      cancelRefresh = ports.scheduleQuoteRefresh(() => void refreshQuotes(), flooredMs);
    };
    if ("unavailable" in result) {
      setState({ ...state, quote: { kind: "unavailable" } });
      schedule(0);
      return;
    }
    const { isSimulated } = result.ok;
    const chat = result.ok.quotes.filter((listed) => listed.kind === "chat");
    const quotes = chat.filter(
      (listed) => !isDocumentModel(listed.model) && !isAppModel(listed.model),
    );
    const documentQuotes = chat.filter((listed) => isDocumentModel(listed.model));
    const appQuotes = chat.filter((listed) => isAppModel(listed.model));
    const shown = state.quote.kind === "ready" ? state.quote.model : undefined;
    const quote = quotes.find((listed) => listed.model === shown) ?? quotes[0];
    if (quote === undefined) return;
    setState({
      ...state,
      quote: {
        kind: "ready",
        isSimulated,
        quotes,
        model: quote.model,
        quote,
        documentQuotes,
        appQuotes,
      },
    });
    schedule(quote.validUntilMs - ports.nowMs());
  }

  async function readBalance(): Promise<bigint | undefined> {
    try {
      const balanceShannons = await ports.readBalanceShannons();
      if (balanceShannons !== undefined) setState({ ...state, balanceShannons });
      return balanceShannons;
    } catch (error) {
      // A balance read only shows a number; the last one shown stays.
      logger?.(`balance not read ${errorName(error)}`);
      return undefined;
    }
  }

  // Polls briefly after a payment: the node may lower local_balance a moment after Success.
  async function showBalanceAfter(
    beforeShannons: bigint | undefined,
    spent: bigint,
  ): Promise<void> {
    const deadlineMs = ports.nowMs() + intervals.balanceTimeoutMs;
    const expected = beforeShannons === undefined ? undefined : beforeShannons - spent;
    for (;;) {
      const read = await readBalance();
      if (expected === undefined || read === expected || ports.nowMs() >= deadlineMs) return;
      await ports.sleep(intervals.balancePollMs);
    }
  }

  async function finish(id: string, change: Partial<ChatMessage>): Promise<void> {
    await store.clear();
    updateMessage(id, change);
    setState({ ...state, hasPending: false });
  }

  // Whether the answer arrived whole; a cut one is asked again with the same payment.
  async function streamAnswer(id: string, stream: AsyncIterable<ChatLine>): Promise<boolean> {
    let text = "";
    updateMessage(id, { answer: text });
    for await (const line of stream) {
      if ("done" in line) {
        await finish(id, {
          status: "done",
          isSimulated: line.isSimulated,
          ...(line.model === undefined ? {} : { model: line.model }),
          ...(line.isCut === true ? { isCut: true as const } : {}),
        });
        return true;
      }
      if (!("delta" in line)) return false;
      text += line.delta;
      updateMessage(id, { answer: text });
    }
    return false;
  }

  async function answer(record: PendingChat): Promise<void> {
    if (record.preimageHex === undefined) return;
    const authorization = formatL402Authorization({
      token: record.token,
      preimageHex: record.preimageHex,
    });
    const request = {
      model: record.model,
      prompt: record.prompt,
      idempotencyKey: record.messageId,
      authorization,
    };
    for (let attempt = 1; ; attempt += 1) {
      updateMessage(record.messageId, { status: "answering" });
      const reply = await ports.requestChat(request);
      if ("stream" in reply && (await streamAnswer(record.messageId, reply.stream))) return;
      if ("refuse" in reply) {
        const status = reply.refuse === "TOKEN_REUSED" ? "already-answered" : "answer-refused";
        return finish(record.messageId, { status, refusal: reply.refuse });
      }
      if ("challenge" in reply) {
        return finish(record.messageId, { status: "answer-refused", refusal: "TOKEN_MALFORMED" });
      }
      // Paid and not answered, or cut off: the service released the token, so the same payment
      // asks again (apps/service/src/l402-gate.ts releases it on both).
      updateMessage(record.messageId, { status: "answer-again" });
      if (attempt >= intervals.answerAttempts) return;
      await ports.sleep(intervals.answerRetryMs);
    }
  }

  async function settle(
    record: PendingChat,
    result: LifecyclePayResult | WaitResult,
    balanceBefore: bigint | undefined,
  ): Promise<void> {
    const id = record.messageId;
    if ("refuse" in result) {
      dropSpend(id);
      return finish(id, { status: "refused", refusal: result.refuse });
    }
    if ("wait" in result) {
      // The node tracks an unsettled payment, which may be this message's own.
      const isTracked = result.wait === "PAYMENT_IN_FLIGHT";
      updateMessage(id, { status: isTracked ? "unknown" : "not-yet" });
      return;
    }
    const observed = result.lastObserved;
    const withHash: PendingChat = {
      ...record,
      paymentHash: result.paymentHash,
      ...(observed === undefined && record.isPaymentObserved !== true
        ? {}
        : { isPaymentObserved: true }),
    };
    if (result.outcome === "failed") {
      dropSpend(id);
      return finish(id, { status: "not-paid" });
    }
    const preimageHex = observed?.payment_preimage;
    if (result.outcome === "timeout" || observed === undefined || preimageHex === undefined) {
      await store.save(withHash);
      updateMessage(id, { status: "unknown" });
      return;
    }
    const paid: PendingChat = {
      ...withHash,
      preimageHex,
      paidFeeShannons: observed.fee,
      paidAtMs: ports.nowMs(),
    };
    await store.save(paid);
    keepSpend({
      id,
      model: baseModelOf(record.model),
      totalShannons: record.priceShannons + observed.fee,
      atMs: record.askedAtMs,
      isConfirmed: true,
      ...(record.workspaceId === undefined ? {} : { workspaceId: record.workspaceId }),
    });
    logger?.(`chat payment ${result.paymentHash} reached`);
    const receipt = receiptOf(paid);
    updateMessage(id, { status: "answering", ...(receipt === undefined ? {} : { receipt }) });
    await showBalanceAfter(balanceBefore, paid.priceShannons + observed.fee);
    await answer(paid);
  }

  async function pay(record: PendingChat): Promise<void> {
    const servicePubkey = ports.servicePubkey;
    if (servicePubkey === undefined) return;
    const balanceBefore = await readBalance();
    let saving: Promise<void> = Promise.resolve();
    const onPaymentHash = (paymentHash: string): void => {
      saving = store.save({ ...record, paymentHash });
    };
    updateMessage(record.messageId, { status: "paying" });
    let result: LifecyclePayResult;
    try {
      result = await ports.pay(
        {
          invoice: record.invoice,
          quote: {
            amountShannons: record.priceShannons,
            payeePublicKey: servicePubkey,
            currency: "Fibt",
            routingFeeShannons: record.quotedFeeShannons,
          },
          maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND,
        },
        onPaymentHash,
      );
    } catch (error) {
      // The send may have gone out: kept as can't confirm yet, and only this invoice is retried.
      logger?.(`chat payment not confirmed ${errorName(error)}`);
      await saving;
      updateMessage(record.messageId, { status: "unknown" });
      return;
    }
    await saving;
    await settle(record, result, balanceBefore);
  }

  // Past its invoice's life a payment the node never reported cannot go out any more: tried once
  // with the same invoice, it is refused as expired before anything is sent, and the chat is free.
  const isLongExpired = (record: PendingChat): boolean =>
    record.isPaymentObserved !== true && ports.nowMs() - record.askedAtMs > LONG_EXPIRED_MS;

  // Always polls first; sends again only the same invoice, and only when the node has never
  // reported its payment, neither before nor in this poll.
  async function resolvePending(record: PendingChat, canResend: boolean): Promise<void> {
    if (record.preimageHex !== undefined) return answer(record);
    const hash = record.paymentHash;
    if (hash === undefined) {
      if (canResend) return pay(record);
      updateMessage(record.messageId, { status: "unknown" });
      return;
    }
    updateMessage(record.messageId, { status: "paying" });
    // A long-expired payment is polled briefly: one that had gone out is known to the node by now.
    const resumeWaitMs = canResend && !isLongExpired(record) ? undefined : intervals.resumeWaitMs;
    const polled = await ports.waitForPayment(
      hash,
      resumeWaitMs === undefined ? undefined : { timeoutMs: resumeWaitMs },
    );
    const isNeverSeen =
      "outcome" in polled &&
      polled.outcome === "timeout" &&
      polled.lastObserved === undefined &&
      record.isPaymentObserved !== true;
    if (isNeverSeen) {
      // Never reported by the node and more than the channel holds: it cannot have gone out.
      if (await cannotCover(record.priceShannons + record.quotedFeeShannons)) {
        dropSpend(record.messageId);
        return finish(record.messageId, { status: "no-funds" });
      }
      if (canResend) return pay(record);
    }
    return settle(record, polled, undefined);
  }

  async function exclusive(run: () => Promise<void>): Promise<void> {
    if (isWorking) return;
    isWorking = true;
    try {
      await run();
    } catch (error) {
      // A store or node error: the saved record stays, so "Check again" resumes the same payment.
      logger?.(`chat step stopped ${errorName(error)}`);
      const last = state.messages.at(-1);
      if (state.hasPending && last?.status === "paying")
        updateMessage(last.id, { status: "unknown" });
    } finally {
      isWorking = false;
    }
  }

  function messageOf(record: PendingChat): ChatMessage {
    const receipt = receiptOf(record);
    return {
      id: record.messageId,
      model: record.model,
      prompt: withoutContext(record.prompt),
      status: "paying",
      answer: "",
      isSimulated: false,
      ...(receipt === undefined ? {} : { receipt }),
      ...(record.workspaceId === undefined ? {} : { workspaceId: record.workspaceId }),
      ...(record.agentName === undefined ? {} : { agentName: record.agentName }),
    };
  }

  async function cannotCover(totalShannons: bigint): Promise<boolean> {
    const balanceShannons = await readBalance();
    return balanceShannons !== undefined && balanceShannons < totalShannons;
  }

  // Past the workspace's own daily budget: every use made in it today, paid or maybe paid, counts.
  function budgetReached(workspace: Workspace | undefined, nextShannons: bigint): boolean {
    const budget = workspace?.dailyBudgetShannons;
    if (workspace === undefined || budget === undefined) return false;
    const spends = (spending.load()?.spends ?? []).filter(
      (spend) => spend.workspaceId === workspace.id,
    );
    return spentTodayShannons(spends, ports.nowMs()) + nextShannons > budget;
  }

  async function sendPrompt(prompt: string, options: SendOptions): Promise<void> {
    const shown = state.quote;
    if (state.hasPending || shown.kind !== "ready" || prompt.trim() === "") return;
    const { appModel, isDocument = false } = options;
    const appQuote =
      appModel === undefined
        ? undefined
        : shown.appQuotes?.find((listed) => listed.model === appModel);
    if (appModel !== undefined && appQuote === undefined) return;
    const opened = ports.workspace?.();
    const workspace = opened === undefined || isPersonal(opened) ? undefined : opened;
    const agent = workspace === undefined ? undefined : options.agent;
    // The agent's model when the service sells it; a document or app step keeps its own variant.
    const agentQuote =
      agent?.model === undefined || isDocument || appQuote !== undefined
        ? undefined
        : shown.quotes.find((listed) => listed.model === agent.model);
    // Without a document variant the document is asked of the picked model at its usual cap.
    const quote =
      appQuote ?? (isDocument ? documentQuoteOf(shown) : undefined) ?? agentQuote ?? shown.quote;
    const maxBytes = isAppModel(quote.model) ? APP_PROMPT_MAX_BYTES : PROMPT_MAX_BYTES;
    const outgoing =
      workspace === undefined
        ? prompt
        : withContext(workspaceContext(workspace, agent), prompt, maxBytes);
    const id = ports.newMessageId();
    const tags = {
      ...(workspace === undefined ? {} : { workspaceId: workspace.id }),
      ...(agent === undefined ? {} : { agentName: agent.name }),
    };
    const message: ChatMessage = {
      id,
      model: quote.model,
      prompt,
      status: "paying",
      answer: "",
      isSimulated: false,
      ...tags,
    };
    const nextShannons = quote.priceShannons + quote.feeShannons;
    const limit =
      limitReached(baseModelOf(quote.model), nextShannons) ??
      (options.isBudgetWaived !== true && budgetReached(workspace, nextShannons)
        ? "WORKSPACE_BUDGET_REACHED"
        : undefined);
    if (limit !== undefined) {
      setState({
        ...state,
        messages: [...state.messages, { ...message, status: "limit-reached", limit }],
      });
      return;
    }
    if (await cannotCover(quote.priceShannons + quote.feeShannons)) {
      setState({ ...state, messages: [...state.messages, { ...message, status: "no-funds" }] });
      return;
    }
    setState({ ...state, messages: [...state.messages, message], hasPending: true });
    const reply = await ports.requestChat({
      model: quote.model,
      prompt: outgoing,
      idempotencyKey: id,
    });
    if ("contentRefused" in reply) {
      updateMessage(id, { status: "content-refused", contentCategory: reply.contentRefused });
      setState({ ...state, hasPending: false });
      return;
    }
    if (!("challenge" in reply)) {
      const refusal = "refuse" in reply ? reply.refuse : "SERVICE_UNAVAILABLE";
      updateMessage(id, { status: "refused", refusal });
      setState({ ...state, hasPending: false });
      return;
    }
    const { challenge } = reply;
    const paymentHash = readL402TokenPaymentHash(challenge.token);
    if (paymentHash === undefined) {
      updateMessage(id, { status: "refused", refusal: "TOKEN_MALFORMED" });
      setState({ ...state, hasPending: false });
      return;
    }
    if (isAboveQuote(challenge, quote)) {
      updateMessage(id, { status: "price-changed" });
      setState({ ...state, hasPending: false });
      await refreshQuotes();
      return;
    }
    const record: PendingChat = {
      messageId: id,
      model: quote.model,
      prompt: outgoing,
      invoice: challenge.invoice,
      token: challenge.token,
      priceUsdMicros: quote.priceUsdMicros,
      priceShannons: challenge.priceShannons,
      quotedFeeShannons: challenge.feeShannons,
      askedAtMs: ports.nowMs(),
      paymentHash,
      ...tags,
    };
    const spend: TaggedSpend = {
      id,
      model: baseModelOf(quote.model),
      totalShannons: challenge.priceShannons + challenge.feeShannons,
      atMs: record.askedAtMs,
      isConfirmed: false,
      ...(workspace === undefined ? {} : { workspaceId: workspace.id }),
    };
    // Counted as spent before paying, so an unconfirmed payment still counts against a limit.
    const limits = spending.load()?.limits;
    if (!spending.recordSpend(spend)) {
      logger?.(`spend not saved ${id}`);
      if (limits === undefined || hasSpendingLimit(limits)) {
        updateMessage(id, { status: "refused", refusal: "STORE_UNAVAILABLE" });
        setState({ ...state, hasPending: false });
        return;
      }
    }
    try {
      await store.save(record);
    } catch (error) {
      // Never paid without a saved record: a reload could otherwise ask for a second invoice.
      logger?.(`chat record not saved ${errorName(error)}`);
      dropSpend(id);
      updateMessage(id, { status: "refused", refusal: "STORE_UNAVAILABLE" });
      setState({ ...state, hasPending: false });
      return;
    }
    await pay(record);
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () =>
      exclusive(async () => {
        if (ports.servicePubkey === undefined) return;
        await refreshQuotes();
        await readBalance();
        const record = await store.load();
        if (record === undefined || isStopped) return;
        setState({ ...state, messages: [...state.messages, messageOf(record)], hasPending: true });
        await resolvePending(record, isLongExpired(record));
      }),
    selectModel(model) {
      if (state.quote.kind !== "ready") return;
      const quote = state.quote.quotes.find((listed) => listed.model === model);
      if (quote !== undefined) setState({ ...state, quote: { ...state.quote, model, quote } });
    },
    send: (prompt, options) => exclusive(() => sendPrompt(prompt, options ?? {})),
    checkAgain: () =>
      exclusive(async () => {
        const record = await store.load();
        if (record !== undefined) await resolvePending(record, true);
      }),
    newChat() {
      if (state.hasPending) return false;
      setState({ ...state, chatId: newChatId(), messages: [] });
      return true;
    },
    openChat(chatId, messages) {
      if (state.hasPending) return false;
      setState({ ...state, chatId, messages });
      return true;
    },
    stop() {
      isStopped = true;
      cancelRefresh();
    },
  };
}

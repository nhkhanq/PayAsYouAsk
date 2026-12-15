import type {
  LifecyclePayResult,
  PaymentOutcome,
  PaymentResult,
  PayInput,
} from "@payasyouask/fiber";
import {
  mintF402Token,
  NO_SPENDING_LIMITS,
  PROMPT_MAX_BYTES,
  promptByteLength,
  type Spend,
  type SpendingLimits,
} from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import type { Channel } from "@payasyouask/fiber";
import {
  createChatSession,
  type ChatSession,
  type ChatSessionPorts,
  type ChatState,
} from "#src/features/chat/chat-session.ts";
import { documentQuoteOf } from "#src/shared/api/quote-view.ts";
import { channelBalanceShannons } from "#src/shared/payments/payment.ts";
import type { PendingChat } from "#src/shared/node/pending-chat.ts";
import type {
  ChatChallenge,
  ChatLine,
  ChatQuote,
  ChatReply,
} from "#src/shared/api/service-client.ts";
import type { TaggedSpend } from "#src/shared/payments/spending-store.ts";
import {
  CONTEXT_END,
  CONTEXT_START,
  PERSONAL,
  type Workspace,
} from "#src/features/workspaces/workspace.ts";

const SERVICE_PUBKEY = `02${"bb".repeat(32)}`;
const INVOICE = "fibt1example0invoice";
const HASH = `0x${"12".repeat(32)}`;
const PREIMAGE = `0x${"34".repeat(32)}`;
const TOKEN = mintF402Token({
  tokenId: new Uint8Array(16).fill(7),
  f402RootKey: new Uint8Array(32).fill(1),
  paymentHash: new Uint8Array(32).fill(0x12),
  model: "fast-chat",
  outputCapTokens: 1000,
  priceShannons: 1_500_000_000n,
  expiresAtMs: 1_800_000_600_000,
});
const NOW_MS = 1_800_000_000_000;
const QUOTE: ChatQuote = {
  model: "fast-chat",
  kind: "chat",
  priceUsdMicros: 10_000n,
  priceShannons: 1_500_000_000n,
  feeShannons: 30_000_000n,
  validUntilMs: NOW_MS + 60_000,
};
const CHALLENGE: ChatChallenge = {
  token: TOKEN,
  invoice: INVOICE,
  priceShannons: QUOTE.priceShannons,
  feeShannons: QUOTE.feeShannons,
  validUntilMs: NOW_MS + 60_000,
};
const PAID_FEE_SHANNONS = 1_500_000n;
const BALANCE_SHANNONS = 100_000_000_000n;
const AUTHORIZATION = `F402 ${TOKEN}:${"34".repeat(32)}`;

const payment = (status: PaymentResult["status"]): PaymentResult => ({
  payment_hash: HASH,
  payment_preimage: status === "Success" ? PREIMAGE : undefined,
  status,
  created_at: 0n,
  last_updated_at: 0n,
  failed_error: undefined,
  fee: status === "Success" ? PAID_FEE_SHANNONS : 0n,
});

const REACHED: PaymentOutcome = {
  outcome: "reached",
  lastObserved: payment("Success"),
  paymentHash: HASH,
};
const STALLED: PaymentOutcome = {
  outcome: "timeout",
  lastObserved: payment("Inflight"),
  paymentHash: HASH,
};
const NEVER_SEEN: PaymentOutcome = {
  outcome: "timeout",
  lastObserved: undefined,
  paymentHash: HASH,
};

async function* lines(...read: ChatLine[]): AsyncGenerator<ChatLine, void, undefined> {
  for (const line of read) {
    await Promise.resolve();
    yield line;
  }
}

const answered = (): ChatReply => ({
  stream: lines({ delta: "Hi" }, { delta: " there" }, { done: true, isSimulated: true }),
});

type Options = {
  readonly pay?: (input: PayInput, onHash: (hash: string) => void) => Promise<LifecyclePayResult>;
  readonly waits?: readonly PaymentOutcome[];
  readonly challenge?: ChatChallenge;
  readonly paidReplies?: readonly ChatReply[];
  readonly record?: PendingChat | undefined;
  readonly quotesUnavailable?: boolean;
  readonly limits?: SpendingLimits;
  readonly spends?: readonly Spend[];
  readonly isSpendingUnreadable?: boolean;
  readonly balanceShannons?: bigint;
};

function harness(options: Options = {}) {
  const calls = {
    pay: [] as PayInput[],
    wait: [] as string[],
    chat: [] as (string | undefined)[],
    quotes: 0,
    refreshDelays: [] as number[],
  };
  const store: { record: PendingChat | undefined; savedBeforePay: boolean } = {
    record: options.record,
    savedBeforePay: false,
  };
  const spending = { limits: options.limits ?? NO_SPENDING_LIMITS, spends: options.spends ?? [] };
  let balanceShannons = options.balanceShannons ?? BALANCE_SHANNONS;
  const paidShannons = (options.challenge ?? CHALLENGE).priceShannons + PAID_FEE_SHANNONS;
  const waits = [...(options.waits ?? [])];
  const paidReplies = [...(options.paidReplies ?? [answered()])];
  const ports: ChatSessionPorts = {
    servicePubkey: SERVICE_PUBKEY,
    fetchQuotes: () => {
      calls.quotes += 1;
      if (options.quotesUnavailable === true) {
        return Promise.resolve({ unavailable: "SERVICE_UNAVAILABLE" as const });
      }
      const image: ChatQuote = { ...QUOTE, model: "fast-image", kind: "image" };
      return Promise.resolve({ ok: { isSimulated: true, quotes: [QUOTE, image] } });
    },
    requestChat: (request) => {
      calls.chat.push(request.authorization);
      if (request.authorization === undefined) {
        return Promise.resolve({ challenge: options.challenge ?? CHALLENGE });
      }
      return Promise.resolve(paidReplies.shift() ?? { unavailable: "ANSWER_UNAVAILABLE" });
    },
    pay: (input, onHash) => {
      store.savedBeforePay ||= store.record?.invoice === input.invoice;
      calls.pay.push(input);
      const run = options.pay ?? (() => Promise.resolve(REACHED));
      return run(input, onHash).then((result) => {
        if ("outcome" in result && result.outcome === "reached") {
          balanceShannons -= paidShannons;
        }
        return result;
      });
    },
    waitForPayment: (paymentHash) => {
      calls.wait.push(paymentHash);
      const outcome = waits.shift() ?? STALLED;
      if (outcome.outcome === "reached") balanceShannons -= paidShannons;
      return Promise.resolve(outcome);
    },
    readBalanceShannons: () => Promise.resolve(balanceShannons),
    store: {
      load: () => Promise.resolve(store.record),
      save: (record) => {
        store.record = record;
        return Promise.resolve();
      },
      clear: () => {
        store.record = undefined;
        return Promise.resolve();
      },
    },
    spending: {
      load: () => (options.isSpendingUnreadable === true ? undefined : spending),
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
    nowMs: () => NOW_MS,
    newMessageId: () => "message-1",
    sleep: () => Promise.resolve(),
    scheduleQuoteRefresh: (_, delayMs) => {
      calls.refreshDelays.push(delayMs);
      return () => undefined;
    },
    intervals: {
      balancePollMs: 1000,
      balanceTimeoutMs: 10_000,
      answerRetryMs: 2000,
      answerAttempts: 2,
      quoteRefreshMinMs: 5000,
    },
  };
  const setBalance = (shannons: bigint): void => {
    balanceShannons = shannons;
  };
  return { ports, calls, store, spending, setBalance };
}

async function started(ports: ChatSessionPorts): Promise<ChatSession> {
  const session = createChatSession(ports);
  await session.start();
  return session;
}

const lastMessage = (state: ChatState) => state.messages.at(-1);

describe("chat session: document mode", () => {
  const DOCUMENT: ChatQuote = {
    ...QUOTE,
    model: "fast-chat:doc",
    priceUsdMicros: 40_000n,
    priceShannons: 6_000_000_000n,
  };

  function documentHarness(quotes: readonly ChatQuote[]) {
    const { ports, spending } = harness({
      challenge: { ...CHALLENGE, priceShannons: DOCUMENT.priceShannons },
    });
    const models: string[] = [];
    const documentPorts: ChatSessionPorts = {
      ...ports,
      fetchQuotes: () => Promise.resolve({ ok: { isSimulated: true, quotes } }),
      requestChat: (request) => {
        if (request.authorization === undefined) models.push(request.model);
        return ports.requestChat(request);
      },
    };
    return { ports: documentPorts, spending, models };
  }

  it("sends a document as the picked model's document variant, counted against that model", async () => {
    const { ports, spending, models } = documentHarness([QUOTE, DOCUMENT]);
    const session = await started(ports);
    const { quote } = session.getState();
    // The variant is never offered as a model of its own.
    expect(quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : []).toEqual([
      "fast-chat",
    ]);
    expect(documentQuoteOf(quote)).toEqual(DOCUMENT);
    await session.send("A report", { isDocument: true });
    expect(models).toEqual(["fast-chat:doc"]);
    expect(spending.spends.map((spend) => [spend.model, spend.totalShannons])).toEqual([
      ["fast-chat", DOCUMENT.priceShannons + PAID_FEE_SHANNONS],
    ]);
    expect(lastMessage(session.getState())?.status).toBe("done");
  });

  it("sends a plain message at the message price, and a document at it when no variant is sold", async () => {
    const withVariant = documentHarness([QUOTE, DOCUMENT]);
    await (await started(withVariant.ports)).send("Hi");
    expect(withVariant.models).toEqual(["fast-chat"]);
    const withoutVariant = documentHarness([QUOTE]);
    const session = await started(withoutVariant.ports);
    expect(documentQuoteOf(session.getState().quote)).toBeUndefined();
    await session.send("A report", { isDocument: true });
    expect(withoutVariant.models).toEqual(["fast-chat"]);
  });
});

describe("chat session: app mode", () => {
  const APP: ChatQuote = {
    ...QUOTE,
    model: "fast-chat:app",
    priceUsdMicros: 100_000n,
    priceShannons: 9_000_000_000n,
  };

  function appHarness(quotes: readonly ChatQuote[]) {
    const { ports, spending } = harness({
      challenge: { ...CHALLENGE, priceShannons: APP.priceShannons },
    });
    const models: string[] = [];
    const appPorts: ChatSessionPorts = {
      ...ports,
      fetchQuotes: () => Promise.resolve({ ok: { isSimulated: true, quotes } }),
      requestChat: (request) => {
        if (request.authorization === undefined) models.push(request.model);
        return ports.requestChat(request);
      },
    };
    return { ports: appPorts, spending, models };
  }

  it("lists app variants apart from the models one can pick, and sends to the one asked for", async () => {
    const { ports, spending, models } = appHarness([QUOTE, APP]);
    const session = await started(ports);
    const { quote } = session.getState();
    expect(quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : []).toEqual([
      "fast-chat",
    ]);
    expect(quote.kind === "ready" ? quote.appQuotes : undefined).toEqual([APP]);
    await session.send("Build a timer", { appModel: "fast-chat:app" });
    expect(models).toEqual(["fast-chat:app"]);
    // Counted against the model it was sold as.
    expect(spending.spends.map((spend) => [spend.model, spend.totalShannons])).toEqual([
      ["fast-chat", APP.priceShannons + PAID_FEE_SHANNONS],
    ]);
    const message = lastMessage(session.getState());
    expect(message?.model).toBe("fast-chat:app");
    expect(message?.status).toBe("done");
  });

  it("sends nothing when the app model asked for is not sold", async () => {
    const { ports, models } = appHarness([QUOTE]);
    const session = await started(ports);
    await session.send("Build a timer", { appModel: "fast-chat:app" });
    expect(models).toEqual([]);
    expect(session.getState().messages).toEqual([]);
  });
});

describe("chat session: price and receipt", () => {
  it("shows the quote before any message is sent", async () => {
    const { ports, calls } = harness();
    const session = await started(ports);
    const { quote } = session.getState();
    expect(quote).toMatchObject({
      kind: "ready",
      isSimulated: true,
      model: "fast-chat",
      quotes: [QUOTE],
      quote: QUOTE,
    });
    expect(calls.pay).toHaveLength(0);
  });

  it("pays the 402's price once, then streams the answer with a receipt", async () => {
    const { ports, calls, store } = harness();
    const session = await started(ports);
    await session.send("Hello");
    expect(calls.pay).toEqual([
      {
        invoice: INVOICE,
        quote: {
          amountShannons: CHALLENGE.priceShannons,
          payeePublicKey: SERVICE_PUBKEY,
          currency: "Fibt",
          routingFeeShannons: CHALLENGE.feeShannons,
        },
        maxFeeRatePerThousand: 150n,
      },
    ]);
    expect(store.savedBeforePay).toBe(true);
    expect(calls.chat).toEqual([undefined, AUTHORIZATION]);
    expect(lastMessage(session.getState())).toMatchObject({
      status: "done",
      answer: "Hi there",
      isSimulated: true,
      receipt: {
        priceUsdMicros: 10_000n,
        priceShannons: QUOTE.priceShannons,
        feeShannons: PAID_FEE_SHANNONS,
        paymentHash: HASH,
        paidAtMs: NOW_MS,
      },
    });
    expect(store.record).toBeUndefined();
    expect(session.getState().hasPending).toBe(false);
  });

  it("shows a balance lower by exactly the price plus the fee paid", async () => {
    const { ports } = harness();
    const session = await started(ports);
    expect(session.getState().balanceShannons).toBe(BALANCE_SHANNONS);
    await session.send("Hello");
    expect(session.getState().balanceShannons).toBe(
      BALANCE_SHANNONS - (QUOTE.priceShannons + PAID_FEE_SHANNONS),
    );
  });
});

describe("chat session: quotes", () => {
  it("asks for the quote again after a failed read, never sooner than the floor", async () => {
    const { ports, calls } = harness({ quotesUnavailable: true });
    const session = await started(ports);
    expect(session.getState().quote.kind).toBe("unavailable");
    expect(calls.refreshDelays).toEqual([5000]);
  });
});

describe("chat session: refusals", () => {
  it.each([
    ["price", { ...CHALLENGE, priceShannons: QUOTE.priceShannons + 1n }],
    ["fee", { ...CHALLENGE, feeShannons: QUOTE.feeShannons + 1n }],
  ])("refuses to pay when the 402 %s is above the shown quote", async (_, challenge) => {
    const { ports, calls, store } = harness({ challenge });
    const session = await started(ports);
    await session.send("Hello");
    expect(calls.pay).toHaveLength(0);
    expect(calls.quotes).toBe(2);
    expect(store.record).toBeUndefined();
    expect(lastMessage(session.getState())?.status).toBe("price-changed");
  });

  it("shows a pay refusal and never asks for the answer", async () => {
    const { ports, calls, store } = harness({
      pay: () => Promise.resolve({ refuse: "INVOICE_PAYEE_MISMATCH" }),
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())).toMatchObject({
      status: "refused",
      refusal: "INVOICE_PAYEE_MISMATCH",
    });
    expect(calls.chat).toEqual([undefined]);
    expect(store.record).toBeUndefined();
  });

  it("shows a moderation refusal by its category and never pays", async () => {
    const { ports, calls, store } = harness();
    const session = await started({
      ...ports,
      requestChat: () => Promise.resolve({ contentRefused: "violence" }),
    });
    await session.send("Hello");
    expect(lastMessage(session.getState())).toMatchObject({
      status: "content-refused",
      contentCategory: "violence",
    });
    expect(session.getState().hasPending).toBe(false);
    expect(calls.pay).toHaveLength(0);
    expect(store.record).toBeUndefined();
  });

  it("says nothing was paid when the payment failed", async () => {
    const failed: PaymentOutcome = {
      outcome: "failed",
      lastObserved: payment("Failed"),
      paymentHash: HASH,
    };
    const { ports, calls, store } = harness({ pay: () => Promise.resolve(failed) });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("not-paid");
    expect(lastMessage(session.getState())?.receipt).toBeUndefined();
    expect(calls.chat).toEqual([undefined]);
    expect(store.record).toBeUndefined();
  });
});

describe("chat session: never pays twice", () => {
  it("shows can't confirm yet on a stalled node, then only polls the same payment", async () => {
    const { ports, calls } = harness({
      pay: () => Promise.resolve(STALLED),
      waits: [STALLED, REACHED],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("unknown");
    expect(lastMessage(session.getState())?.receipt).toBeUndefined();
    await session.checkAgain();
    expect(lastMessage(session.getState())?.status).toBe("unknown");
    await session.checkAgain();
    expect(calls.pay).toHaveLength(1);
    expect(calls.wait).toEqual([HASH, HASH]);
    expect(calls.chat).toEqual([undefined, AUTHORIZATION]);
    expect(lastMessage(session.getState())?.status).toBe("done");
  });

  it("keeps an unconfirmed payment on screen: no new chat until it settles", async () => {
    const { ports } = harness({
      pay: () => Promise.resolve(STALLED),
      waits: [REACHED],
    });
    const session = await started(ports);
    const firstChat = session.getState().chatId;
    await session.send("Hello");
    expect(session.getState().hasPending).toBe(true);
    expect(session.newChat()).toBe(false);
    expect(session.openChat("old", [])).toBe(false);
    expect(session.getState().chatId).toBe(firstChat);
    await session.checkAgain();
    expect(session.newChat()).toBe(true);
    expect(session.getState().chatId).not.toBe(firstChat);
    expect(session.getState().messages).toEqual([]);
  });

  it("pays nothing and asks for no invoice when the channel holds less than the price", async () => {
    const { ports, calls, store } = harness({ balanceShannons: 0n });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("no-funds");
    expect(calls.chat).toEqual([]);
    expect(calls.pay).toEqual([]);
    expect(store.record).toBeUndefined();
    expect(session.getState().hasPending).toBe(false);
  });

  it("ends a payment the node never saw as not paid once the channel cannot cover it", async () => {
    const results: LifecyclePayResult[] = [NEVER_SEEN];
    const { ports, calls, store, setBalance } = harness({
      pay: () => Promise.resolve(results.shift() ?? REACHED),
      waits: [NEVER_SEEN],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("unknown");
    setBalance(0n);
    await session.checkAgain();
    expect(lastMessage(session.getState())?.status).toBe("no-funds");
    expect(calls.pay).toHaveLength(1);
    expect(store.record).toBeUndefined();
  });

  it("retries the identical invoice when the node never recorded the payment", async () => {
    const results: LifecyclePayResult[] = [NEVER_SEEN, REACHED];
    const { ports, calls } = harness({
      pay: () => Promise.resolve(results.shift() ?? REACHED),
      waits: [NEVER_SEEN],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("unknown");
    await session.checkAgain();
    expect(calls.wait).toEqual([HASH]);
    expect(calls.pay.map((input) => input.invoice)).toEqual([INVOICE, INVOICE]);
    expect(calls.chat).toEqual([undefined, AUTHORIZATION]);
  });

  it("polls first after pay threw, and never re-sends once the poll sees the payment", async () => {
    const { ports, calls } = harness({
      pay: () => Promise.reject(new Error("lost reply")),
      waits: [STALLED, REACHED],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("unknown");
    await session.checkAgain();
    await session.checkAgain();
    expect(calls.pay).toHaveLength(1);
    expect(calls.wait).toEqual([HASH, HASH]);
    expect(lastMessage(session.getState())?.status).toBe("done");
  });

  it("shows can't confirm yet when the node tracks a payment in flight", async () => {
    const { ports } = harness({ pay: () => Promise.resolve({ wait: "PAYMENT_IN_FLIGHT" }) });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("unknown");
  });

  it("saves the token's payment hash in the record before paying", async () => {
    const seen: (string | undefined)[] = [];
    const { ports, store } = harness({
      pay: () => {
        seen.push(store.record?.paymentHash);
        return Promise.resolve(REACHED);
      },
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(seen).toEqual([HASH]);
  });

  it("asks a cut-off answer again with the same payment, never paying again", async () => {
    const cut = (): ChatReply => ({ stream: lines({ delta: "Hi" }, { interrupted: true }) });
    const { ports, calls, store } = harness({ paidReplies: [cut(), cut(), answered()] });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("answer-again");
    expect(store.record?.preimageHex).toBe(PREIMAGE);
    await session.checkAgain();
    expect(calls.pay).toHaveLength(1);
    expect(calls.chat).toEqual([undefined, AUTHORIZATION, AUTHORIZATION, AUTHORIZATION]);
    expect(lastMessage(session.getState())).toMatchObject({ status: "done", answer: "Hi there" });
    expect(store.record).toBeUndefined();
  });

  it("resumes after a reload by polling the saved payment, never a new invoice", async () => {
    const first = harness({
      pay: (_, onHash) => {
        onHash(HASH);
        return new Promise<LifecyclePayResult>(() => undefined);
      },
    });
    const session = await started(first.ports);
    void session.send("Hello");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(first.store.record).toMatchObject({ invoice: INVOICE, paymentHash: HASH });

    const reloaded = harness({ record: first.store.record, waits: [REACHED] });
    const resumed = await started(reloaded.ports);
    expect(reloaded.calls.pay).toHaveLength(0);
    expect(reloaded.calls.wait).toEqual([HASH]);
    expect(reloaded.calls.chat).toEqual([AUTHORIZATION]);
    expect(lastMessage(resumed.getState())?.status).toBe("done");
  });

  it("ends a reloaded payment the node never saw as not paid when the channel cannot cover it", async () => {
    const first = harness({
      pay: (_, onHash) => {
        onHash(HASH);
        return new Promise<LifecyclePayResult>(() => undefined);
      },
    });
    const session = await started(first.ports);
    void session.send("Hello");
    await new Promise((resolve) => setTimeout(resolve, 0));

    const reloaded = harness({
      record: first.store.record,
      waits: [NEVER_SEEN],
      balanceShannons: 0n,
    });
    const resumed = await started(reloaded.ports);
    expect(reloaded.calls.pay).toHaveLength(0);
    expect(reloaded.calls.wait).toEqual([HASH]);
    expect(lastMessage(resumed.getState())?.status).toBe("no-funds");
    expect(reloaded.store.record).toBeUndefined();
    expect(resumed.getState().hasPending).toBe(false);
  });

  it("on reload, tries a long-expired payment the node never saw once, and lets the chat go", async () => {
    const first = harness({ pay: () => new Promise<LifecyclePayResult>(() => undefined) });
    const session = await started(first.ports);
    void session.send("Hello");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const saved = first.store.record;
    if (saved === undefined) throw new Error("nothing was saved");

    const reloaded = harness({
      record: { ...saved, askedAtMs: NOW_MS - 2 * 60 * 60_000 },
      waits: [NEVER_SEEN],
      pay: () => Promise.resolve({ refuse: "INVOICE_EXPIRED" }),
    });
    const resumed = await started(reloaded.ports);
    expect(reloaded.calls.pay.map((input) => input.invoice)).toEqual([saved.invoice]);
    expect(lastMessage(resumed.getState())).toMatchObject({
      status: "refused",
      refusal: "INVOICE_EXPIRED",
    });
    expect(resumed.getState().hasPending).toBe(false);
    expect(reloaded.store.record).toBeUndefined();
  });

  it("on reload, only polls a recent payment the node never saw", async () => {
    const first = harness({ pay: () => new Promise<LifecyclePayResult>(() => undefined) });
    const session = await started(first.ports);
    void session.send("Hello");
    await new Promise((resolve) => setTimeout(resolve, 0));
    const reloaded = harness({ record: first.store.record });
    const resumed = await started(reloaded.ports);
    expect(reloaded.calls.pay).toHaveLength(0);
    expect(resumed.getState().hasPending).toBe(true);
  });

  it("asks for the answer again with the same payment after ANSWER_UNAVAILABLE", async () => {
    const { ports, calls } = harness({
      paidReplies: [{ unavailable: "ANSWER_UNAVAILABLE" }, answered()],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(calls.pay).toHaveLength(1);
    expect(calls.chat).toEqual([undefined, AUTHORIZATION, AUTHORIZATION]);
    expect(lastMessage(session.getState())?.status).toBe("done");
  });

  it("shows the receipt and no second answer when the token was already used", async () => {
    const { ports, store } = harness({ paidReplies: [{ refuse: "TOKEN_REUSED" }] });
    const session = await started(ports);
    await session.send("Hello");
    const message = lastMessage(session.getState());
    expect(message?.status).toBe("already-answered");
    expect(message?.receipt?.paymentHash).toBe(HASH);
    expect(store.record).toBeUndefined();
  });
});

describe("chat session: spending limits", () => {
  const TOTAL = QUOTE.priceShannons + QUOTE.feeShannons;
  const daily = (dailyShannons: bigint): SpendingLimits => ({
    dailyShannons,
    perModelShannons: new Map(),
  });
  const earlier = (isConfirmed: boolean): Spend => ({
    id: "message-0",
    model: "fast-chat",
    totalShannons: 1n,
    atMs: NOW_MS - 1000,
    isConfirmed,
  });

  it.each([
    ["daily", daily(TOTAL), "DAILY_LIMIT_REACHED"],
    ["model", { perModelShannons: new Map([["fast-chat", TOTAL]]) }, "MODEL_LIMIT_REACHED"],
  ] as const)(
    "refuses past the %s limit before any invoice or payment",
    async (_, limits, code) => {
      const { ports, calls } = harness({ limits, spends: [earlier(true)] });
      const session = await started(ports);
      await session.send("Hello");
      expect(calls.chat).toEqual([]);
      expect(calls.pay).toHaveLength(0);
      expect(lastMessage(session.getState())).toMatchObject({
        status: "limit-reached",
        limit: code,
      });
      expect(session.getState().hasPending).toBe(false);
    },
  );

  it("counts a payment we can't confirm yet as spent", async () => {
    const { ports, calls } = harness({ limits: daily(TOTAL), spends: [earlier(false)] });
    const session = await started(ports);
    await session.send("Hello");
    expect(calls.pay).toHaveLength(0);
    expect(lastMessage(session.getState())?.limit).toBe("DAILY_LIMIT_REACHED");
  });

  it("pays nothing when the saved limits cannot be read", async () => {
    const { ports, calls } = harness({ isSpendingUnreadable: true });
    const session = await started(ports);
    await session.send("Hello");
    expect(calls.pay).toHaveLength(0);
    expect(lastMessage(session.getState())?.limit).toBe("SPENDING_UNREADABLE");
  });

  it("keeps an unconfirmed payment as spent, then records what Success paid", async () => {
    const { ports, spending } = harness({
      pay: () => Promise.resolve(STALLED),
      waits: [REACHED],
    });
    const session = await started(ports);
    await session.send("Hello");
    expect(spending.spends).toEqual([
      {
        id: "message-1",
        model: "fast-chat",
        totalShannons: TOTAL,
        atMs: NOW_MS,
        isConfirmed: false,
      },
    ]);
    await session.checkAgain();
    expect(spending.spends).toEqual([
      {
        id: "message-1",
        model: "fast-chat",
        totalShannons: QUOTE.priceShannons + PAID_FEE_SHANNONS,
        atMs: NOW_MS,
        isConfirmed: true,
      },
    ]);
  });

  it("forgets the spend once the payment failed", async () => {
    const failed: PaymentOutcome = {
      outcome: "failed",
      lastObserved: payment("Failed"),
      paymentHash: HASH,
    };
    const { ports, spending } = harness({ pay: () => Promise.resolve(failed) });
    const session = await started(ports);
    await session.send("Hello");
    expect(spending.spends).toEqual([]);
  });
});

describe("channelBalanceShannons", () => {
  const channel = (stateName: string, localBalance: bigint): Channel =>
    ({ state: { state_name: stateName }, local_balance: localBalance }) as unknown as Channel;

  it("counts only ready channels, so an unconfirmed funding shows nothing to spend", () => {
    const channels = [
      channel("ChannelReady", 50n),
      channel("AwaitingChannelReady", 200n),
      channel("Closed", 30n),
    ];
    expect(channelBalanceShannons(channels)).toBe(50n);
  });
});

describe("chat session: workspaces", () => {
  const AGENT_QUOTE: ChatQuote = { ...QUOTE, model: "smart-chat" };
  const WORKSPACE: Workspace = {
    ...PERSONAL,
    id: "ws-crypto",
    name: "Crypto",
    instructions: "Explain the risks first.",
    notes: "I follow CKB.",
    agents: [
      { id: "a1", name: "Market Analyst", role: "Describe what moved.", model: "smart-chat" },
      { id: "a2", name: "Helper", role: "Help.", model: "not-sold" },
    ],
  };

  function workspaceHarness(workspace: Workspace, options: Options = {}) {
    const { ports, spending, calls } = harness(options);
    const sent: { model: string; prompt: string }[] = [];
    const workspacePorts: ChatSessionPorts = {
      ...ports,
      workspace: () => workspace,
      fetchQuotes: () =>
        Promise.resolve({ ok: { isSimulated: true, quotes: [QUOTE, AGENT_QUOTE] } }),
      requestChat: (request) => {
        sent.push({ model: request.model, prompt: request.prompt });
        return ports.requestChat(request);
      },
    };
    return { ports: workspacePorts, spending, calls, sent };
  }

  it("sends the workspace's instructions and notes in front, and shows only what was typed", async () => {
    const { ports, sent, spending } = workspaceHarness(WORKSPACE);
    const session = await started(ports);
    await session.send("What is CKB?");
    expect(sent[0]?.prompt).toContain("Explain the risks first.");
    expect(sent[0]?.prompt).toContain("I follow CKB.");
    expect(sent[0]?.prompt.endsWith("What is CKB?")).toBe(true);
    // The paid retry sends the very prompt the token was bought for.
    expect(sent[1]?.prompt).toBe(sent[0]?.prompt);
    const message = lastMessage(session.getState());
    expect(message?.prompt).toBe("What is CKB?");
    expect(message?.workspaceId).toBe("ws-crypto");
    expect(message?.status).toBe("done");
    expect(spending.spends.map((spend) => (spend as TaggedSpend).workspaceId)).toEqual([
      "ws-crypto",
    ]);
  });

  it("adds nothing in Personal", async () => {
    const { ports, sent } = workspaceHarness(PERSONAL);
    const session = await started(ports);
    await session.send("Hello");
    expect(sent[0]?.prompt).toBe("Hello");
    expect(lastMessage(session.getState())?.workspaceId).toBeUndefined();
  });

  it("sends a named agent's role, to its model when that model is sold", async () => {
    const { ports, sent } = workspaceHarness(WORKSPACE);
    const session = await started(ports);
    const analyst = WORKSPACE.agents[0];
    await session.send("@Market Analyst today?", analyst === undefined ? {} : { agent: analyst });
    expect(sent[0]?.model).toBe("smart-chat");
    expect(sent[0]?.prompt).toContain("Describe what moved.");
    expect(lastMessage(session.getState())?.agentName).toBe("Market Analyst");
  });

  it("keeps the picked model when the agent's model is not sold", async () => {
    const { ports, sent } = workspaceHarness(WORKSPACE);
    const session = await started(ports);
    const helper = WORKSPACE.agents[1];
    await session.send("@Helper hi", helper === undefined ? {} : { agent: helper });
    expect(sent[0]?.model).toBe(QUOTE.model);
  });

  it("never lets the context push a message past the prompt cap", async () => {
    const long = { ...WORKSPACE, notes: "n".repeat(PROMPT_MAX_BYTES) };
    const { ports, sent } = workspaceHarness(long);
    const session = await started(ports);
    const typed = "q".repeat(PROMPT_MAX_BYTES - 100);
    await session.send(typed);
    expect(promptByteLength(sent[0]?.prompt ?? "")).toBeLessThanOrEqual(PROMPT_MAX_BYTES);
    expect(sent[0]?.prompt.endsWith(typed)).toBe(true);
  });

  it("refuses a message past the workspace's daily budget before asking for an invoice", async () => {
    const price = QUOTE.priceShannons + QUOTE.feeShannons;
    const budgeted = { ...WORKSPACE, dailyBudgetShannons: price + 1n };
    const earlier: TaggedSpend = {
      id: "earlier",
      model: "fast-chat",
      totalShannons: 2n,
      atMs: NOW_MS - 1000,
      isConfirmed: true,
      workspaceId: "ws-crypto",
    };
    const { ports, sent, calls } = workspaceHarness(budgeted, { spends: [earlier] });
    const session = await started(ports);
    await session.send("Hello");
    const message = lastMessage(session.getState());
    expect(message?.status).toBe("limit-reached");
    expect(message?.limit).toBe("WORKSPACE_BUDGET_REACHED");
    expect(sent).toEqual([]);
    expect(calls.pay).toEqual([]);
  });

  it("counts only the workspace's own spends against its budget", async () => {
    const price = QUOTE.priceShannons + QUOTE.feeShannons;
    const budgeted = { ...WORKSPACE, dailyBudgetShannons: price };
    const elsewhere: Spend = {
      id: "elsewhere",
      model: "fast-chat",
      totalShannons: price,
      atMs: NOW_MS - 1000,
      isConfirmed: true,
    };
    const { ports } = workspaceHarness(budgeted, { spends: [elsewhere] });
    const session = await started(ports);
    await session.send("Hello");
    expect(lastMessage(session.getState())?.status).toBe("done");
  });

  it("sends once past the budget when asked, but never past a global limit", async () => {
    const price = QUOTE.priceShannons + QUOTE.feeShannons;
    const budgeted = { ...WORKSPACE, dailyBudgetShannons: 1n };
    const waived = workspaceHarness(budgeted);
    const session = await started(waived.ports);
    await session.send("Hello", { isBudgetWaived: true });
    expect(lastMessage(session.getState())?.status).toBe("done");

    const limited = workspaceHarness(budgeted, {
      limits: { dailyShannons: price - 1n, perModelShannons: new Map() },
    });
    const capped = await started(limited.ports);
    await capped.send("Hello", { isBudgetWaived: true });
    expect(lastMessage(capped.getState())?.limit).toBe("DAILY_LIMIT_REACHED");
    expect(limited.calls.pay).toEqual([]);
  });

  it("shows a reloaded payment without the context and with its workspace", async () => {
    const record: PendingChat = {
      messageId: "message-1",
      model: QUOTE.model,
      prompt: `${CONTEXT_START}Crypto]\nNotes: x${CONTEXT_END}What is CKB?`,
      invoice: INVOICE,
      token: TOKEN,
      priceUsdMicros: QUOTE.priceUsdMicros,
      priceShannons: QUOTE.priceShannons,
      quotedFeeShannons: QUOTE.feeShannons,
      askedAtMs: NOW_MS,
      paymentHash: HASH,
      workspaceId: "ws-crypto",
    };
    const { ports } = workspaceHarness(WORKSPACE, { record, waits: [STALLED] });
    const session = await started(ports);
    const message = lastMessage(session.getState());
    expect(message?.prompt).toBe("What is CKB?");
    expect(message?.workspaceId).toBe("ws-crypto");
  });
});

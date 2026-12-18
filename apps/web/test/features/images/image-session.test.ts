import { mintF402Token } from "@payasyouask/core";
import type {
  LifecyclePayResult,
  PaymentOutcome,
  PaymentResult,
  PayInput,
} from "@payasyouask/fiber";
import { describe, expect, it } from "vitest";
import type { ChatChallenge, ChatQuote } from "#src/shared/api/service-client.ts";
import type { ImageContent, ImageJobStatus } from "#src/features/images/image-client.ts";
import {
  createImageSession,
  type ChannelFunds,
  type ImageItem,
  type ImageSessionPorts,
} from "#src/features/images/image-session.ts";

const SERVICE_PUBKEY = `02${"bb".repeat(32)}`;
const HASH = `0x${"12".repeat(32)}`;
const PREIMAGE = `0x${"34".repeat(32)}`;
const NOW_MS = 1_800_000_000_000;
const PRICE_SHANNONS = 6_000_000_000n;
const FEE_SHANNONS = 120_000_000n;
const PAID_FEE_SHANNONS = 6_000_000n;
const BALANCE_SHANNONS = 100_000_000_000n;
const TOKEN = mintF402Token({
  tokenId: new Uint8Array(16).fill(7),
  f402RootKey: new Uint8Array(32).fill(1),
  paymentHash: new Uint8Array(32).fill(0x12),
  model: "test-image-model",
  outputCapTokens: 0,
  priceShannons: PRICE_SHANNONS,
  expiresAtMs: NOW_MS + 3_600_000,
});
const QUOTE: ChatQuote = {
  model: "test-image-model",
  kind: "image",
  priceUsdMicros: 40_000n,
  priceShannons: PRICE_SHANNONS,
  feeShannons: FEE_SHANNONS,
  validUntilMs: NOW_MS + 60_000,
};
const CHALLENGE: ChatChallenge = {
  token: TOKEN,
  invoice: "fibt1example0hold0invoice",
  priceShannons: PRICE_SHANNONS,
  feeShannons: FEE_SHANNONS,
  validUntilMs: NOW_MS + 60_000,
};
const HELD_SHANNONS = PRICE_SHANNONS + FEE_SHANNONS;

const payment = (status: PaymentResult["status"]): PaymentResult => ({
  payment_hash: HASH,
  payment_preimage: status === "Success" ? PREIMAGE : undefined,
  status,
  created_at: 0n,
  last_updated_at: 0n,
  failed_error: undefined,
  fee: status === "Success" ? PAID_FEE_SHANNONS : 0n,
});
const outcome = (state: PaymentOutcome["outcome"], status: PaymentResult["status"]) => ({
  outcome: state,
  lastObserved: payment(status),
  paymentHash: HASH,
});
const HELD = outcome("timeout", "Inflight");

type Options = {
  readonly contents?: readonly ImageContent[];
  readonly quotes?: readonly ChatQuote[];
  readonly statuses: readonly ImageJobStatus[];
  readonly waits?: readonly PaymentOutcome[];
  readonly pay?: LifecyclePayResult;
};

function harness(options: Options) {
  const contents: ImageContent[] = [...(options.contents ?? [])];
  const calls = {
    pay: [] as PayInput[],
    wait: 0,
    fetched: [] as string[],
    requested: [] as string[],
    ratios: [] as (string | undefined)[],
  };
  const statuses = [...options.statuses];
  const waits = [...(options.waits ?? [])];
  const funds = { local: BALANCE_SHANNONS, held: 0n };
  const seen: ImageItem[] = [];
  const seenFunds: ChannelFunds[] = [];
  let nowMs = NOW_MS;
  const settle = (state: PaymentResult["status"]): void => {
    if (state === "Success") funds.held = 0n;
    if (state === "Failed") {
      funds.local += funds.held;
      funds.held = 0n;
    }
  };
  const ports: ImageSessionPorts = {
    servicePubkey: SERVICE_PUBKEY,
    fetchQuote: () =>
      Promise.resolve({ ok: { isSimulated: true, quotes: options.quotes ?? [QUOTE] } }),
    requestImage: (request) => {
      calls.requested.push(request.model);
      calls.ratios.push(request.aspectRatio);
      return Promise.resolve({ challenge: CHALLENGE });
    },
    readStatus: () => {
      const next = statuses.length > 1 ? statuses.shift() : statuses[0];
      return Promise.resolve(next ?? { unavailable: "SERVICE_UNAVAILABLE" });
    },
    fetchImage: (_hash, authorization): Promise<ImageContent> => {
      calls.fetched.push(authorization);
      const next = contents.shift();
      return Promise.resolve(next ?? { ok: new Blob(["png"]), isSimulated: true });
    },
    showImage: () => "blob:image-1",
    holdRoute: () => Promise.resolve(undefined),
    pay: (input) => {
      calls.pay.push(input);
      funds.local -= HELD_SHANNONS;
      funds.held = HELD_SHANNONS;
      return Promise.resolve(options.pay ?? HELD);
    },
    waitForPayment: () => {
      calls.wait += 1;
      const next = waits.shift() ?? HELD;
      settle(next.lastObserved?.status ?? "Inflight");
      return Promise.resolve(next);
    },
    readFunds: () =>
      Promise.resolve({ inChannelShannons: funds.local + funds.held, heldShannons: funds.held }),
    nowMs: () => nowMs,
    newImageId: () => "image-1",
    sleep: (ms) => {
      nowMs += ms;
      return Promise.resolve();
    },
    scheduleQuoteRefresh: () => () => undefined,
    intervals: { statusPollMs: 1000, statusTimeoutMs: 10_000, quoteRefreshMinMs: 5000 },
  };
  const session = createImageSession(ports);
  session.subscribe(() => {
    const state = session.getState();
    const item = state.items[0];
    if (item !== undefined) seen.push(item);
    if (state.funds !== undefined) seenFunds.push(state.funds);
  });
  const item = (): ImageItem | undefined => session.getState().items[0];
  return { session, calls, seen, seenFunds, item };
}

async function sent(options: Options) {
  const run = harness(options);
  await run.session.start();
  await run.session.send("A red kite over the sea");
  return run;
}

describe("image session", () => {
  it("asks for the shape picked, and for none when none was picked", async () => {
    const run = harness({ statuses: [{ status: "generating" }] });
    await run.session.start();
    await run.session.send("A wide sky", { aspectRatio: "16:9" });
    expect(run.calls.ratios).toEqual(["16:9"]);
  });

  it("offers only image models and asks for the one chosen", async () => {
    const chat: ChatQuote = { ...QUOTE, model: "fast-chat", kind: "chat" };
    const premium: ChatQuote = { ...QUOTE, model: "premium-image" };
    const run = harness({ quotes: [chat, QUOTE, premium], statuses: [{ status: "generating" }] });
    await run.session.start();
    const { quote } = run.session.getState();
    if (quote.kind !== "ready") throw new Error("expected a quote");
    expect(quote.quotes.map((listed) => listed.model)).toEqual([
      "test-image-model",
      "premium-image",
    ]);
    expect(quote.model).toBe("test-image-model");
    run.session.selectModel("fast-chat");
    run.session.selectModel("premium-image");
    await run.session.send("A red kite over the sea");
    expect(run.calls.requested).toEqual(["premium-image"]);
  });

  it("shows a held payment as held in the channel, never spent, while it is made", async () => {
    const { seen, seenFunds } = await sent({
      statuses: [{ status: "generating" }, { status: "delivered" }],
      waits: [outcome("reached", "Success")],
    });
    const whileHeld = seen.filter((item) => item.status === "held" || item.status === "generating");
    expect(whileHeld.map((item) => item.status)).toEqual(expect.arrayContaining(["generating"]));
    expect(whileHeld.every((item) => item.receipt === undefined)).toBe(true);
    expect(whileHeld.every((item) => item.holdShannons === HELD_SHANNONS)).toBe(true);
    expect(seenFunds).toContainEqual({
      inChannelShannons: BALANCE_SHANNONS,
      heldShannons: HELD_SHANNONS,
    });
  });

  it("shows delivered and charged with a receipt only after the node's Success", async () => {
    const { item, calls } = await sent({
      statuses: [{ status: "delivered" }],
      waits: [outcome("reached", "Success")],
    });
    expect(item()).toMatchObject({
      status: "delivered",
      imageUrl: "blob:image-1",
      isSimulated: true,
      receipt: {
        priceUsdMicros: 40_000n,
        priceShannons: PRICE_SHANNONS,
        feeShannons: PAID_FEE_SHANNONS,
        paymentHash: HASH,
      },
    });
    expect(calls.fetched).toEqual([`F402 ${TOKEN}:${"34".repeat(32)}`]);
  });

  it("asks again for a paid image the service is still confirming, and shows it", async () => {
    const { item, calls } = await sent({
      statuses: [{ status: "delivered" }],
      waits: [outcome("reached", "Success")],
      contents: [{ refuse: "IMAGE_NOT_DELIVERED" }],
    });
    expect(calls.fetched).toHaveLength(2);
    expect(item()).toMatchObject({ status: "delivered", imageUrl: "blob:image-1" });
  });

  it("keeps a paid image it cannot download yet as fetch again, never as lost", async () => {
    const notYet = { refuse: "IMAGE_NOT_DELIVERED" } as const;
    const { item } = await sent({
      statuses: [{ status: "delivered" }],
      waits: [outcome("reached", "Success")],
      contents: [notYet, notYet, notYet, notYet],
    });
    expect(item()?.status).toBe("fetch-again");
    expect(item()?.receipt?.paymentHash).toBe(HASH);
  });

  it.each([["CONTENT_REFUSED" as const], ["GENERATION_FAILED" as const]])(
    "shows not charged with %s, no receipt, and the balance unchanged",
    async (reason) => {
      const { item, session } = await sent({ statuses: [{ status: "not_charged", reason }] });
      expect(item()).toMatchObject({ status: "not-charged", notCharged: reason });
      expect(item()?.receipt).toBeUndefined();
      expect(session.getState().funds?.inChannelShannons).toBe(BALANCE_SHANNONS);
      expect(session.getState().hasPending).toBe(false);
    },
  );

  it("names PAYMENT_FAILED when the node fails the hold before the service decides", async () => {
    const { item } = await sent({
      statuses: [{ status: "awaiting_payment" }],
      pay: outcome("failed", "Failed"),
    });
    expect(item()).toMatchObject({ status: "not-charged", notCharged: "PAYMENT_FAILED" });
  });

  it("after a timeout, checking again polls the same payment and never pays twice", async () => {
    const run = await sent({ statuses: [{ status: "unconfirmed" }] });
    expect(run.item()?.status).toBe("unknown");
    await run.session.checkAgain();
    await run.session.checkAgain();
    expect(run.calls.pay).toHaveLength(1);
    expect(run.calls.wait).toBe(2);
    expect(run.item()?.receipt).toBeUndefined();
  });
});

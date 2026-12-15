// One image at a time: quote, hold invoice, pay, held while it is made, then delivered and
// charged, or not charged and released. A paid hold is only ever polled, never sent again.
import { formatF402Authorization, readF402TokenPaymentHash } from "@payasyouask/core";
import type {
  Channel,
  LifecyclePayResult,
  PaymentResult,
  PayInput,
  PinnedRoute,
} from "@payasyouask/fiber";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import {
  isChannelReady,
  MAX_FEE_RATE_PER_THOUSAND,
  type Receipt,
  type WaitResult,
} from "#src/shared/payments/payment.ts";
import type { QuotesResult } from "#src/shared/api/service-client.ts";
import type {
  ImageContent,
  ImageJobStatus,
  ImageReply,
  ImageRequest,
  NotChargedReason,
} from "#src/features/images/image-client.ts";
import type { ImageAspectRatio } from "#src/features/images/aspect-ratio.ts";

/** Downloads of a paid image tried before it waits for Check again. */
const FETCH_ATTEMPTS = 4;

export type ImageStatus =
  | "paying"
  | "not-yet"
  | "held"
  | "generating"
  | "unknown"
  | "delivered"
  | "fetch-again"
  | "not-downloaded"
  | "not-charged"
  | "refused"
  | "price-changed";

/** Why the hold was released: the service's reason, or the payment failing on the way. */
export type NotChargedCause = NotChargedReason | "PAYMENT_FAILED";

export type ImageItem = {
  readonly id: string;
  readonly model: string;
  readonly prompt: string;
  readonly status: ImageStatus;
  /** Price plus fee: what stays held in the user's channel until the outcome is known. */
  readonly holdShannons?: bigint;
  readonly notCharged?: NotChargedCause;
  readonly refusal?: string;
  readonly receipt?: Receipt;
  readonly imageUrl?: string;
  /** The delivered picture's MIME type, which names the file it is saved as. */
  readonly imageType?: string;
  readonly isSimulated: boolean;
};

/** Held money is still in the channel: it counts in `inChannelShannons` until it is settled. */
export type ChannelFunds = { readonly inChannelShannons: bigint; readonly heldShannons: bigint };

export type ImageState = {
  readonly quote: QuoteView;
  readonly items: readonly ImageItem[];
  readonly funds?: ChannelFunds;
  readonly hasPending: boolean;
};

export type ImageIntervals = {
  readonly statusPollMs: number;
  readonly statusTimeoutMs: number;
  readonly quoteRefreshMinMs: number;
};

export type ImageSessionPorts = {
  readonly servicePubkey: string | undefined;
  readonly fetchQuote: () => Promise<QuotesResult>;
  readonly requestImage: (request: ImageRequest) => Promise<ImageReply>;
  readonly readStatus: (paymentHash: string) => Promise<ImageJobStatus>;
  readonly fetchImage: (paymentHash: string, authorization: string) => Promise<ImageContent>;
  readonly showImage: (image: Blob) => string;
  /** Keeps a delivered picture on this device, so a reload never loses one that was paid for. */
  readonly keepImage?: (item: ImageItem, image: Blob) => void;
  readonly holdRoute: () => Promise<PinnedRoute | undefined>;
  readonly pay: (input: PayInput) => Promise<LifecyclePayResult>;
  readonly waitForPayment: (paymentHash: string) => Promise<WaitResult>;
  readonly readFunds: () => Promise<ChannelFunds | undefined>;
  readonly nowMs: () => number;
  readonly newImageId: () => string;
  readonly sleep: (ms: number) => Promise<void>;
  readonly scheduleQuoteRefresh: (run: () => void, delayMs: number) => () => void;
  readonly intervals: ImageIntervals;
  readonly logger?: (line: string) => void;
};

export type ImageSession = {
  readonly getState: () => ImageState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly start: () => Promise<void>;
  readonly selectModel: (model: string) => void;
  readonly send: (
    prompt: string,
    options?: { readonly aspectRatio?: ImageAspectRatio },
  ) => Promise<void>;
  readonly checkAgain: () => Promise<void>;
  readonly stop: () => void;
};

type Pending = {
  readonly id: string;
  readonly invoice: string;
  readonly token: string;
  readonly paymentHash: string;
  readonly priceUsdMicros: bigint;
  readonly priceShannons: bigint;
  readonly feeShannons: bigint;
  /** Sent, or reported by the node: from then on it is polled, never sent again. */
  isSent: boolean;
  preimageHex?: string;
  receipt?: Receipt;
};

export function channelFunds(channels: readonly Channel[]): ChannelFunds {
  const live = channels.filter(isChannelReady);
  const sum = (read: (channel: Channel) => bigint): bigint =>
    live.reduce((total, channel) => total + read(channel), 0n);
  const heldShannons = sum((channel) => channel.offered_tlc_balance);
  const inChannelShannons = sum((channel) => channel.local_balance) + heldShannons;
  return { inChannelShannons, heldShannons };
}

const errorName = (error: unknown): string => (error instanceof Error ? error.name : "unknown");

export function createImageSession(ports: ImageSessionPorts): ImageSession {
  const { intervals, logger } = ports;
  const listeners = new Set<() => void>();
  let state: ImageState = {
    quote: ports.servicePubkey === undefined ? { kind: "not-configured" } : { kind: "loading" },
    items: [],
    hasPending: false,
  };
  let pending: Pending | undefined;
  let isWorking = false;
  let isStopped = false;
  let cancelRefresh: () => void = () => undefined;

  function setState(next: ImageState): void {
    state = next;
    for (const listener of listeners) listener();
  }

  function updateItem(id: string, change: Partial<ImageItem>): void {
    const items = state.items.map((item) => (item.id === id ? { ...item, ...change } : item));
    setState({ ...state, items });
  }

  function end(id: string, change: Partial<ImageItem>): void {
    pending = undefined;
    updateItem(id, change);
    setState({ ...state, hasPending: false });
  }

  async function refreshQuote(): Promise<void> {
    cancelRefresh();
    const result = await ports.fetchQuote();
    if (isStopped) return;
    const schedule = (delayMs: number): void => {
      const flooredMs = Math.max(delayMs, intervals.quoteRefreshMinMs);
      cancelRefresh = ports.scheduleQuoteRefresh(() => void refreshQuote(), flooredMs);
    };
    const quotes =
      "ok" in result ? result.ok.quotes.filter((listed) => listed.kind === "image") : [];
    const shown = state.quote.kind === "ready" ? state.quote.model : undefined;
    const quote = quotes.find((listed) => listed.model === shown) ?? quotes[0];
    if (!("ok" in result) || quote === undefined) {
      setState({ ...state, quote: { kind: "unavailable" } });
      schedule(0);
      return;
    }
    const { isSimulated } = result.ok;
    setState({
      ...state,
      quote: { kind: "ready", isSimulated, quotes, model: quote.model, quote },
    });
    schedule(quote.validUntilMs - ports.nowMs());
  }

  async function readFunds(): Promise<void> {
    try {
      const funds = await ports.readFunds();
      if (funds !== undefined) setState({ ...state, funds });
    } catch (error) {
      // A balance read only shows a number; the last one shown stays.
      logger?.(`funds not read ${errorName(error)}`);
    }
  }

  async function notCharged(record: Pending, cause: NotChargedCause): Promise<void> {
    end(record.id, { status: "not-charged", notCharged: cause });
    await readFunds();
  }

  async function fetchContent(record: Pending): Promise<void> {
    const { preimageHex, receipt } = record;
    if (preimageHex === undefined || receipt === undefined) return;
    const authorization = formatF402Authorization({ token: record.token, preimageHex });
    let content = await ports.fetchImage(record.paymentHash, authorization);
    // Paid, and the service may still be confirming its own settle: asked again shortly, and
    // never shown as lost, since downloads with the preimage can be repeated.
    for (let attempt = 1; attempt < FETCH_ATTEMPTS; attempt += 1) {
      if (!("refuse" in content) || content.refuse !== "IMAGE_NOT_DELIVERED") break;
      await ports.sleep(intervals.statusPollMs);
      content = await ports.fetchImage(record.paymentHash, authorization);
    }
    if ("refuse" in content && content.refuse === "IMAGE_NOT_DELIVERED") {
      updateItem(record.id, { status: "fetch-again", receipt });
      return;
    }
    if ("ok" in content) {
      const imageUrl = ports.showImage(content.ok);
      const shown = state.items.find((item) => item.id === record.id);
      if (shown !== undefined) {
        ports.keepImage?.(
          { ...shown, status: "delivered", receipt, imageType: content.ok.type },
          content.ok,
        );
      }
      end(record.id, {
        status: "delivered",
        receipt,
        imageUrl,
        imageType: content.ok.type,
        isSimulated: content.isSimulated,
      });
      return;
    }
    if ("refuse" in content) {
      end(record.id, { status: "not-downloaded", receipt, refusal: content.refuse });
      return;
    }
    updateItem(record.id, { status: "fetch-again", receipt });
  }

  async function charged(
    record: Pending,
    payment: PaymentResult,
    preimageHex: string,
  ): Promise<void> {
    record.preimageHex = preimageHex;
    record.receipt = {
      priceUsdMicros: record.priceUsdMicros,
      priceShannons: record.priceShannons,
      feeShannons: payment.fee,
      paymentHash: record.paymentHash,
      paidAtMs: ports.nowMs(),
    };
    logger?.(`image payment ${record.paymentHash} settled`);
    await readFunds();
    await fetchContent(record);
  }

  async function reasonOf(record: Pending): Promise<NotChargedCause> {
    const status = await ports.readStatus(record.paymentHash);
    return "status" in status && status.status === "not_charged" ? status.reason : "PAYMENT_FAILED";
  }

  // The service settles on delivery; only the node's own Success, with its preimage, is a charge.
  async function confirmCharge(record: Pending): Promise<void> {
    const polled = await ports.waitForPayment(record.paymentHash);
    const preimageHex = "outcome" in polled ? polled.lastObserved?.payment_preimage : undefined;
    if ("outcome" in polled && polled.outcome === "reached" && preimageHex !== undefined) {
      const payment = polled.lastObserved;
      if (payment !== undefined) return charged(record, payment, preimageHex);
    }
    if ("outcome" in polled && polled.outcome === "failed") {
      return notCharged(record, await reasonOf(record));
    }
    updateItem(record.id, { status: "unknown" });
  }

  async function follow(record: Pending): Promise<void> {
    const deadlineMs = ports.nowMs() + intervals.statusTimeoutMs;
    await readFunds();
    for (;;) {
      const read = await ports.readStatus(record.paymentHash);
      if ("unknown" in read) break;
      if ("status" in read) {
        if (read.status === "delivered") return confirmCharge(record);
        if (read.status === "not_charged") return notCharged(record, read.reason);
        if (read.status === "awaiting_payment") updateItem(record.id, { status: "held" });
        if (read.status === "generating") updateItem(record.id, { status: "generating" });
      }
      if (ports.nowMs() >= deadlineMs || isStopped) break;
      await ports.sleep(intervals.statusPollMs);
    }
    updateItem(record.id, { status: "unknown" });
  }

  async function settle(record: Pending, result: LifecyclePayResult | WaitResult): Promise<void> {
    if ("refuse" in result) {
      end(record.id, { status: "refused", refusal: result.refuse });
      return;
    }
    if ("wait" in result) {
      const isTracked = result.wait === "PAYMENT_IN_FLIGHT";
      updateItem(record.id, { status: isTracked ? "unknown" : "not-yet" });
      return;
    }
    if (result.lastObserved !== undefined) record.isSent = true;
    if (result.outcome === "failed") return notCharged(record, await reasonOf(record));
    const { lastObserved } = result;
    const preimageHex = lastObserved?.payment_preimage;
    if (result.outcome === "reached" && lastObserved !== undefined && preimageHex !== undefined) {
      return charged(record, lastObserved, preimageHex);
    }
    updateItem(record.id, { status: "held" });
    await follow(record);
  }

  async function pay(record: Pending): Promise<void> {
    const servicePubkey = ports.servicePubkey;
    if (servicePubkey === undefined) return;
    updateItem(record.id, { status: "paying" });
    const route = await ports.holdRoute();
    let result: LifecyclePayResult;
    try {
      result = await ports.pay({
        invoice: record.invoice,
        quote: {
          amountShannons: record.priceShannons,
          payeePublicKey: servicePubkey,
          currency: "Fibt",
          routingFeeShannons: record.feeShannons,
        },
        maxFeeRatePerThousand: MAX_FEE_RATE_PER_THOUSAND,
        ...(route === undefined ? {} : { route }),
      });
    } catch (error) {
      // The send may have gone out: from now on this payment is only polled.
      logger?.(`image payment not confirmed ${errorName(error)}`);
      record.isSent = true;
      updateItem(record.id, { status: "unknown" });
      return;
    }
    if ("outcome" in result) record.isSent = true;
    await settle(record, result);
  }

  async function sendPrompt(prompt: string, aspectRatio?: ImageAspectRatio): Promise<void> {
    const shown = state.quote;
    if (state.hasPending || shown.kind !== "ready" || prompt.trim() === "") return;
    const { quote } = shown;
    const id = ports.newImageId();
    const { model } = quote;
    const item: ImageItem = { id, model, prompt, status: "paying", isSimulated: false };
    setState({ ...state, items: [...state.items, item], hasPending: true });
    const isVideo = quote.videoSeconds !== undefined;
    const reply = await ports.requestImage({
      model: quote.model,
      prompt,
      idempotencyKey: id,
      ...(aspectRatio === undefined || isVideo ? {} : { aspectRatio }),
    });
    if (!("challenge" in reply)) {
      const refusal = "refuse" in reply ? reply.refuse : reply.unavailable;
      end(id, { status: "refused", refusal });
      return;
    }
    const { challenge } = reply;
    const paymentHash = readF402TokenPaymentHash(challenge.token);
    if (paymentHash === undefined) {
      end(id, { status: "refused", refusal: "TOKEN_MALFORMED" });
      return;
    }
    const isAbove =
      challenge.priceShannons > quote.priceShannons || challenge.feeShannons > quote.feeShannons;
    if (isAbove) {
      end(id, { status: "price-changed" });
      await refreshQuote();
      return;
    }
    const record: Pending = {
      id,
      invoice: challenge.invoice,
      token: challenge.token,
      paymentHash,
      priceUsdMicros: quote.priceUsdMicros,
      priceShannons: challenge.priceShannons,
      feeShannons: challenge.feeShannons,
      isSent: false,
    };
    pending = record;
    updateItem(id, { holdShannons: challenge.priceShannons + challenge.feeShannons });
    await pay(record);
  }

  async function exclusive(run: () => Promise<void>): Promise<void> {
    if (isWorking) return;
    isWorking = true;
    try {
      await run();
    } catch (error) {
      // A node or network error: the payment stays pending, so "Check again" polls it.
      logger?.(`image step stopped ${errorName(error)}`);
      if (pending !== undefined) updateItem(pending.id, { status: "unknown" });
    } finally {
      isWorking = false;
    }
  }

  async function resume(record: Pending): Promise<void> {
    if (record.receipt !== undefined) return fetchContent(record);
    if (!record.isSent) return pay(record);
    updateItem(record.id, { status: "held" });
    const polled = await ports.waitForPayment(record.paymentHash);
    if ("wait" in polled) {
      updateItem(record.id, { status: "unknown" });
      return;
    }
    return polled.outcome === "timeout" ? follow(record) : settle(record, polled);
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
        await refreshQuote();
        await readFunds();
      }),
    selectModel(model) {
      if (state.quote.kind !== "ready") return;
      const quote = state.quote.quotes.find((listed) => listed.model === model);
      if (quote !== undefined) setState({ ...state, quote: { ...state.quote, model, quote } });
    },
    send: (prompt, options) => exclusive(() => sendPrompt(prompt, options?.aspectRatio)),
    checkAgain: () =>
      exclusive(async () => {
        if (pending !== undefined) await resume(pending);
      }),
    stop() {
      isStopped = true;
      cancelRefresh();
    },
  };
}

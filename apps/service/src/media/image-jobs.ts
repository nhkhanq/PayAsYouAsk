// Image requests paid with hold invoices: settled only on delivery, cancelled on failure, refusal
// or the hold limit. Jobs and their preimages live in memory only.
import { createHash } from "node:crypto";
import {
  checkInvoiceWithinQuote,
  mintF402Token,
  verifyF402Authorization,
  F402_TOKEN_ID_BYTES,
  type F402RefusalCode,
} from "@payasyouask/core";
import {
  FiberRpcError,
  invoiceHeldState,
  isOutcomeUnknown,
  pollUntil,
  type CkbInvoiceStatus,
} from "@payasyouask/fiber";
import {
  IMAGE_MIME_TYPES,
  type GeneratedImage,
  type ImageGenerator,
  type ImageAspectRatio,
  type ImageRequest,
} from "#src/media/image-generator.ts";
import type { HoldInvoiceNode } from "#src/payments/invoice-node.ts";
import { TOKEN_LIFETIME_MS, type ChallengeResult } from "#src/payments/f402-gate.ts";
import { createPendingChallenges } from "#src/payments/pending-challenges.ts";
import type { QuoteBook } from "#src/pricing/quote-book.ts";
import type { Quote } from "#src/pricing/quote.ts";
import type { UsageBudget } from "#src/usage/usage-ledger.ts";

export const IMAGE_INVOICE_EXPIRY_SEC = 120n;
// How long past an invoice's expiry, or the hold limit, an image's cap unit stays held while the
// final status is read.
const IMAGE_UNIT_MARGIN_MS = 60_000;
// 160 min, the smallest fnn 0.10.1 accepts, so a forgotten hold is released as soon as possible.
export const IMAGE_FINAL_EXPIRY_DELTA_MS = 9_600_000n;
export const DEFAULT_IMAGE_HOLD_LIMIT_MS = 600_000;
// Below the ~125 concurrent TLCs an fnn 0.10.1 channel takes in practice.
export const MAX_LIVE_IMAGE_JOBS = 100;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const RETRY_MAX_DELAY_MS = 30_000;
const PREIMAGE_BYTES = 32;
const MAX_PENDING_CHALLENGES = 10_000;

export type ImageJobStatus =
  "awaiting_payment" | "generating" | "delivered" | "not_charged" | "unconfirmed";
export type NotChargedReason =
  | "GENERATION_FAILED"
  | "CONTENT_REFUSED"
  | "HOLD_LIMIT_REACHED"
  | "INVOICE_EXPIRED"
  | "SERVICE_STOPPING";
export type ImageJobStatusView = {
  readonly status: ImageJobStatus;
  readonly reason?: NotChargedReason;
  readonly simulated?: true;
};
export type ImageContentRefusal =
  F402RefusalCode | "TOKEN_JOB_MISMATCH" | "JOB_UNKNOWN" | "IMAGE_NOT_DELIVERED";
export type ImageContentResult =
  | { readonly ok: GeneratedImage; readonly simulated?: true }
  | { readonly refuse: ImageContentRefusal };

export type ImageJobs = {
  readonly challenge: (request: {
    readonly model: string;
    readonly prompt: string;
    readonly aspectRatio?: ImageAspectRatio;
    readonly bodyHash: string;
    readonly idempotencyKey?: string;
    /** The caller's address, to limit how many unpaid challenges one client holds. */
    readonly client?: string;
  }) => Promise<ChallengeResult>;
  readonly status: (paymentHashHex: string) => ImageJobStatusView | undefined;
  readonly content: (authorization: string, paymentHashHex: string) => ImageContentResult;
  /**
   * For a stop: cancels every hold not yet decided, so its payer's funds return now, and waits until
   * every job is final, including a settle already under way. Never resolves while the node cannot
   * be reached: race it against a time limit.
   */
  readonly drain: () => Promise<void>;
  readonly stop: () => void;
};

type Decision = "none" | "settle" | "cancel";
type Generated =
  | { readonly ok: GeneratedImage; readonly simulated?: true }
  | { readonly refuse: NotChargedReason };

type Job = {
  readonly paymentHash: Uint8Array;
  readonly tokenIdHex: string;
  readonly model: string;
  readonly deadlineAtMs: number;
  readonly tokenExpiresAtMs: number;
  readonly abort: AbortController;
  preimage: Uint8Array | undefined;
  request: ImageRequest | undefined;
  status: ImageJobStatus;
  reason: NotChargedReason | undefined;
  decision: Decision;
  image: GeneratedImage | undefined;
  isSimulated: boolean;
  deadlineTimer: NodeJS.Timeout | undefined;
};

type Draft = {
  readonly quote: Quote;
  readonly request: ImageRequest;
  readonly preimage: Uint8Array;
  readonly tokenId: Uint8Array;
  readonly client: string | undefined;
};

type Pending = {
  readonly idempotencyKey: string;
  readonly bodyHash: string;
  readonly draft: Draft;
  attempt: Promise<ChallengeResult>;
};

const FINAL: ReadonlySet<ImageJobStatus> = new Set(["delivered", "not_charged"]);
const INVOICE_UNCONFIRMED: ChallengeResult = { wait: "INVOICE_UNCONFIRMED" };
const SERVICE_BUSY: ChallengeResult = { wait: "SERVICE_BUSY" };

const hexKey = (hex: string): string => (hex.startsWith("0x") ? hex.slice(2) : hex).toLowerCase();
const isValidImage = (image: GeneratedImage): boolean =>
  image.bytes.length > 0 && IMAGE_MIME_TYPES.includes(image.mimeType);

export function createImageJobs(options: {
  readonly node: HoldInvoiceNode;
  readonly generator: ImageGenerator;
  readonly f402RootKey: Uint8Array;
  readonly quotes: QuoteBook;
  readonly holdLimitMs: number;
  readonly now: () => number;
  readonly randomBytes: (size: number) => Uint8Array;
  readonly onError: (error: unknown, paymentHashHex: string) => void;
  readonly pollIntervalMs?: number;
  /** Caps: a unit is reserved before the hold invoice, committed on delivery, released otherwise. */
  readonly budget?: UsageBudget;
}): ImageJobs {
  const { node, generator, f402RootKey, quotes, holdLimitMs, now, randomBytes, onError, budget } =
    options;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const jobs = new Map<string, Job>();
  const challenges = new Map<string, ChallengeResult>();
  const pending = createPendingChallenges<Pending>({ maxEntries: MAX_PENDING_CHALLENGES });
  const retryTimers = new Set<NodeJS.Timeout>();
  let isStopped = false;

  const keyOf = (job: Job): string => Buffer.from(job.paymentHash).toString("hex");
  const isFinal = (job: Job): boolean => FINAL.has(job.status);
  // Read through functions: both change during an await, which TypeScript's narrowing ignores.
  const hasStopped = (): boolean => isStopped;
  const hasDecided = (job: Job): boolean => job.decision !== "none";
  const liveJobs = (): number => [...jobs.values()].filter((job) => !isFinal(job)).length;

  function background(job: Job, work: Promise<void>): void {
    work.catch((error: unknown) => {
      // The deadline aborts the watch on purpose; the deadline handler owns the job from there.
      if (job.abort.signal.aborted && error === job.abort.signal.reason) return;
      onError(error, keyOf(job));
    });
  }

  function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        retryTimers.delete(timer);
        resolve();
      }, ms);
      retryTimers.add(timer);
    });
  }

  function conclude(job: Job, status: "delivered" | "not_charged", reason?: NotChargedReason) {
    if (!isFinal(job)) {
      if (status === "delivered") budget?.commit(job.tokenIdHex, job.model, now());
      else budget?.release(job.tokenIdHex);
    }
    job.status = status;
    job.reason =
      status === "not_charged" ? (reason ?? job.reason ?? "GENERATION_FAILED") : undefined;
    if (status === "not_charged") job.image = undefined;
    job.preimage = undefined;
    job.request = undefined;
    clearTimeout(job.deadlineTimer);
  }

  async function readStatus(job: Job): Promise<CkbInvoiceStatus | undefined> {
    try {
      return await node.readInvoiceStatus(job.paymentHash);
    } catch (error) {
      // Any read error leaves the outcome unknown; the caller retries the same call.
      if (!(error instanceof FiberRpcError)) throw error;
      return undefined;
    }
  }

  async function callNode(job: Job, action: "settle" | "cancel"): Promise<void> {
    try {
      if (action === "cancel") await node.cancelHold(job.paymentHash);
      else if (job.preimage !== undefined) {
        await node.settleHold({ paymentHash: job.paymentHash, preimage: job.preimage });
      }
    } catch (error) {
      // Resolved by reading get_invoice next, never by the error text: replies on a Paid or
      // Cancelled hold are not documented for fnn 0.10.1.
      if (!(error instanceof FiberRpcError)) throw error;
    }
  }

  // Final status from get_invoice only: through a hop, a settle reply proves nothing (fnn 0.10.1).
  async function finish(job: Job, first: "settle" | "cancel"): Promise<void> {
    let action = first;
    for (let attempt = 0; !isStopped; attempt += 1) {
      if (attempt > 0)
        await delay(Math.min(RETRY_MAX_DELAY_MS, pollIntervalMs * 2 ** (attempt - 1)));
      if (hasStopped()) return;
      await callNode(job, action);
      const status = await readStatus(job);
      if (status === "Paid" || status === "Cancelled" || status === "Expired") {
        conclude(job, status === "Paid" ? "delivered" : "not_charged");
        return;
      }
      job.status = "unconfirmed";
      if (action === "settle" && status === "Received" && now() >= job.deadlineAtMs) {
        action = "cancel";
        job.decision = "cancel";
        job.reason = "HOLD_LIMIT_REACHED";
      }
    }
  }

  async function generate(job: Job, request: ImageRequest): Promise<Generated> {
    try {
      const result = await generator(request, job.abort.signal);
      if ("refuse" in result) return result;
      return isValidImage(result.ok) ? result : { refuse: "GENERATION_FAILED" };
    } catch (error) {
      // A failed generation is an expected outcome: the hold is cancelled and nothing is charged.
      if (!job.abort.signal.aborted) onError(error, keyOf(job));
      return { refuse: "GENERATION_FAILED" };
    }
  }

  async function watch(job: Job): Promise<void> {
    const outcome = await pollUntil({
      read: () => node.readInvoiceStatus(job.paymentHash),
      observe: invoiceHeldState,
      intervalMs: pollIntervalMs,
      timeoutMs: Math.max(0, job.deadlineAtMs - now()),
      signal: job.abort.signal,
      // Any read error is "can't confirm yet": one refused read must not end the watch.
      isTransientError: (error) => error instanceof FiberRpcError,
    });
    if (outcome.outcome === "timeout" || hasDecided(job)) return;
    // Only an Open invoice turns Expired; a Received hold outlives its expiry (fnn 0.10.1).
    if (outcome.outcome === "failed") {
      conclude(job, "not_charged", "INVOICE_EXPIRED");
      return;
    }
    const { request } = job;
    if (request === undefined) return;
    // Paid and held: the unit still counts against the cap, but no longer as the client's unpaid one,
    // and it is held until the job ends: delivered (commit) or cancelled (release) by the deadline.
    budget?.markPaid(job.tokenIdHex, job.deadlineAtMs + IMAGE_UNIT_MARGIN_MS);
    job.status = "generating";
    const generated = await generate(job, request);
    // A late image is discarded: once the deadline passed or a cancel began, never settle.
    if (hasDecided(job) || now() >= job.deadlineAtMs) return;
    if ("refuse" in generated) {
      job.decision = "cancel";
      job.reason = generated.refuse;
      return finish(job, "cancel");
    }
    job.image = generated.ok;
    job.isSimulated = generated.simulated === true;
    job.decision = "settle";
    return finish(job, "settle");
  }

  function onDeadline(job: Job): void {
    job.abort.abort();
    if (isFinal(job) || job.decision !== "none") return;
    job.decision = "cancel";
    job.reason = "HOLD_LIMIT_REACHED";
    background(job, finish(job, "cancel"));
  }

  function prune(nowMs: number): void {
    for (const [key, job] of jobs) {
      if (isFinal(job) && job.tokenExpiresAtMs <= nowMs) {
        jobs.delete(key);
        challenges.delete(key);
      }
    }
  }

  const tokenIdOf = (draft: Draft): string => Buffer.from(draft.tokenId).toString("hex");

  async function issue(draft: Draft): Promise<ChallengeResult> {
    const paymentHash = new Uint8Array(createHash("sha256").update(draft.preimage).digest());
    const key = Buffer.from(paymentHash).toString("hex");
    const known = challenges.get(key);
    if (known !== undefined) return known;
    if (liveJobs() >= MAX_LIVE_IMAGE_JOBS) return SERVICE_BUSY;
    const { quote } = draft;
    let invoice;
    try {
      invoice = await node.createHoldInvoice({
        priceShannons: quote.priceShannons,
        invoiceExpirySec: IMAGE_INVOICE_EXPIRY_SEC,
        finalExpiryDeltaMs: IMAGE_FINAL_EXPIRY_DELTA_MS,
        paymentHash,
      });
    } catch (error) {
      if (isOutcomeUnknown(error)) return INVOICE_UNCONFIRMED;
      throw error;
    }
    // The node's own report: an invoice above the quote is never handed to the user.
    if (
      "refuse" in checkInvoiceWithinQuote({ invoiceAmountShannons: invoice.amountShannons, quote })
    ) {
      return { refuse: "INVOICE_ABOVE_QUOTE" };
    }
    const raced = challenges.get(key);
    if (raced !== undefined) return raced;
    // The invoice exists only now, perhaps after a retry: hold the unit while it can be paid (plus a
    // margin for the status read); once paid, the watch extends it to the job's deadline. If the unit
    // had lapsed and the cap or the client's limit is reached by now, the invoice is never handed out.
    const issuedAtMs = now();
    const held = budget?.extend(
      quote.model,
      tokenIdOf(draft),
      issuedAtMs + Number(IMAGE_INVOICE_EXPIRY_SEC) * 1000 + IMAGE_UNIT_MARGIN_MS,
      issuedAtMs,
      draft.client,
    );
    if (held !== undefined && "refuse" in held) return held;
    const deadlineAtMs = issuedAtMs + holdLimitMs;
    const tokenExpiresAtMs = deadlineAtMs + TOKEN_LIFETIME_MS;
    const token = mintF402Token({
      tokenId: draft.tokenId,
      f402RootKey,
      paymentHash,
      model: quote.model,
      outputCapTokens: quote.outputCapTokens,
      priceShannons: quote.priceShannons,
      expiresAtMs: tokenExpiresAtMs,
    });
    const job: Job = {
      paymentHash,
      tokenIdHex: tokenIdOf(draft),
      model: quote.model,
      deadlineAtMs,
      tokenExpiresAtMs,
      abort: new AbortController(),
      preimage: draft.preimage,
      request: draft.request,
      status: "awaiting_payment",
      reason: undefined,
      decision: "none",
      image: undefined,
      isSimulated: false,
      deadlineTimer: undefined,
    };
    job.deadlineTimer = setTimeout(
      () => {
        onDeadline(job);
      },
      Math.max(0, deadlineAtMs - now()),
    );
    jobs.set(key, job);
    const result: ChallengeResult = {
      ok: {
        token,
        invoiceAddress: invoice.invoiceAddress,
        paymentHashHex: `0x${key}`,
        priceShannons: quote.priceShannons,
        feeShannons: quote.feeShannons,
        totalShannons: quote.totalShannons,
        validUntilMs: quote.validUntilMs,
      },
    };
    challenges.set(key, result);
    background(job, watch(job));
    return result;
  }

  async function issueReserved(draft: Draft): Promise<ChallengeResult> {
    try {
      const result = await issue(draft);
      if (!("ok" in result)) budget?.release(tokenIdOf(draft));
      return result;
    } catch (error) {
      budget?.release(tokenIdOf(draft));
      throw error;
    }
  }

  async function retryPending(entry: Pending): Promise<ChallengeResult> {
    const seen = entry.attempt;
    const result = await seen;
    if (!("wait" in result)) return result;
    if (entry.attempt === seen) entry.attempt = issuePending(entry);
    return entry.attempt;
  }

  async function issuePending(entry: Pending): Promise<ChallengeResult> {
    try {
      const result = await issue(entry.draft);
      // A refused invoice was never handed out: its unit must not hold the cap.
      if ("refuse" in result) budget?.release(tokenIdOf(entry.draft));
      return result;
    } catch (error) {
      pending.delete(entry.idempotencyKey);
      budget?.release(tokenIdOf(entry.draft));
      throw error;
    }
  }

  return {
    async challenge({ model, prompt, aspectRatio, bodyHash, idempotencyKey, client }) {
      const nowMs = now();
      prune(nowMs);
      // A retry keeps the invoice and quote it was first issued with, even if the rate has gone stale.
      const known =
        idempotencyKey === undefined ? undefined : pending.get(idempotencyKey, nowMs)?.value;
      if (known !== undefined) {
        return known.bodyHash === bodyHash
          ? retryPending(known)
          : { refuse: "IDEMPOTENCY_KEY_REUSED" };
      }
      const quoted = quotes.quote(model);
      if ("refuse" in quoted) return quoted;
      const draft: Draft = {
        quote: quoted.ok,
        request: { model, prompt, ...(aspectRatio === undefined ? {} : { aspectRatio }) },
        preimage: randomBytes(PREIMAGE_BYTES),
        tokenId: randomBytes(F402_TOKEN_ID_BYTES),
        client,
      };
      // Before any hold invoice: a refused request costs nothing and never meets a payment.
      const reserved = budget?.reserve(
        quoted.ok.model,
        tokenIdOf(draft),
        // While a first invoice could be paid; issuing it extends this, and a paid hold extends it to
        // the job's deadline.
        nowMs + Number(IMAGE_INVOICE_EXPIRY_SEC) * 1000 + IMAGE_UNIT_MARGIN_MS,
        nowMs,
        client,
      );
      if (reserved !== undefined && "refuse" in reserved) return reserved;
      if (idempotencyKey === undefined) return issueReserved(draft);
      const entry: Pending = {
        idempotencyKey,
        bodyHash,
        draft,
        attempt: Promise.resolve(INVOICE_UNCONFIRMED),
      };
      const expiresAtMs = nowMs + holdLimitMs + TOKEN_LIFETIME_MS;
      const isStored = pending.set(idempotencyKey, { expiresAtMs, value: entry }, nowMs);
      if (!isStored) budget?.release(tokenIdOf(draft));
      return isStored ? retryPending(entry) : SERVICE_BUSY;
    },

    status(paymentHashHex) {
      const job = jobs.get(hexKey(paymentHashHex));
      if (job === undefined) return undefined;
      const { status, reason } = job;
      return {
        status,
        ...(status === "not_charged" && reason !== undefined ? { reason } : {}),
        ...(job.isSimulated ? { simulated: true } : {}),
      };
    },

    content(authorization, paymentHashHex) {
      const job = jobs.get(hexKey(paymentHashHex));
      if (job === undefined) return { refuse: "JOB_UNKNOWN" };
      // Downloads are repeatable: the preimage proves the hold was settled, so no token is used up.
      const check = verifyF402Authorization({
        authorization,
        f402RootKey,
        nowMs: now(),
        isTokenUsed: () => false,
      });
      if ("refuse" in check) return check;
      if (!Buffer.from(check.ok.paymentHash).equals(job.paymentHash)) {
        return { refuse: "TOKEN_JOB_MISMATCH" };
      }
      // A valid preimage proves the hold was settled: the payer learns it only then. So the image
      // is handed over even while get_invoice has not shown Paid yet, as a settle that just landed.
      return job.image !== undefined && job.status !== "not_charged"
        ? { ok: job.image, ...(job.isSimulated ? { simulated: true } : {}) }
        : { refuse: "IMAGE_NOT_DELIVERED" };
    },

    async drain() {
      for (const job of jobs.values()) {
        if (isFinal(job) || hasDecided(job)) continue;
        clearTimeout(job.deadlineTimer);
        job.abort.abort();
        job.decision = "cancel";
        job.reason = "SERVICE_STOPPING";
        background(job, finish(job, "cancel"));
      }
      while (liveJobs() > 0 && !hasStopped()) await delay(pollIntervalMs);
    },

    stop() {
      isStopped = true;
      for (const timer of retryTimers) clearTimeout(timer);
      retryTimers.clear();
      for (const job of jobs.values()) {
        clearTimeout(job.deadlineTimer);
        job.abort.abort();
      }
    },
  };
}

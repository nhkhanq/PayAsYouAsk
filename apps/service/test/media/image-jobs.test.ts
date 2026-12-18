import { createHash } from "node:crypto";
import { FiberRpcError, type CkbInvoiceStatus } from "@payasyouask/fiber";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GenerationResult, ImageGenerator } from "#src/media/image-generator.ts";
import {
  createImageJobs,
  MAX_LIVE_IMAGE_JOBS,
  type ImageJobs,
  type ImageJobStatusView,
} from "#src/media/image-jobs.ts";
import type { HoldInvoiceNode } from "#src/payments/invoice-node.ts";
import { createQuoteBook } from "#src/pricing/quote-book.ts";
import { PLACEHOLDER_IMAGE_QUOTE_TABLE } from "#src/pricing/quote.ts";
import { createUsageLedger, type UsageLedger } from "#src/usage/usage-ledger.ts";

const HOLD_LIMIT_MS = 600_000;
const POLL_INTERVAL_MS = 1000;
const ROOT_KEY = new Uint8Array(32).fill(0xcd);
const PNG = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" as const };

// `becomes`: the invoice status the call left behind although its reply was an error.
type Failure = { readonly error: FiberRpcError; readonly becomes?: CkbInvoiceStatus };

const sha256Hex = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");
const lost = (becomes?: CkbInvoiceStatus): Failure => ({
  error: new FiberRpcError("RPC_TIMEOUT", "no reply"),
  ...(becomes === undefined ? {} : { becomes }),
});

// As fnn 0.10.1 behaves: a settle is refused on an unpaid or cancelled hold or a wrong preimage.
function fakeHoldNode() {
  const statuses = new Map<string, CkbInvoiceStatus>();
  const settles: { hashHex: string; preimageHex: string }[] = [];
  const cancels: string[] = [];
  const settleFailures: Failure[] = [];
  const cancelFailures: Failure[] = [];
  const createFailures: FiberRpcError[] = [];
  const readFailures: FiberRpcError[] = [];
  let creations = 0;
  // Shannons the node adds above the quote, to model an invoice the service must not hand out.
  const overcharge = { shannons: 0n };
  const refuse = (message: string) => Promise.reject(new FiberRpcError("RPC_ERROR", message));

  const node: HoldInvoiceNode = {
    createHoldInvoice({ paymentHash }) {
      const failure = createFailures.shift();
      if (failure !== undefined) return Promise.reject(failure);
      creations += 1;
      const hashHex = hexOf(paymentHash);
      statuses.set(hashHex, "Open");
      return Promise.resolve({
        invoiceAddress: `fibd1${hashHex.slice(0, 40)}`,
        paymentHashHex: `0x${hashHex}`,
        amountShannons: 400_000_000n + overcharge.shannons,
      });
    },
    readInvoiceStatus(paymentHash) {
      const failure = readFailures.shift();
      if (failure !== undefined) return Promise.reject(failure);
      const status = statuses.get(hexOf(paymentHash));
      return status === undefined ? refuse("invoice not found") : Promise.resolve(status);
    },
    settleHold({ paymentHash, preimage }) {
      const hashHex = hexOf(paymentHash);
      settles.push({ hashHex, preimageHex: hexOf(preimage) });
      const failure = settleFailures.shift();
      if (failure !== undefined) {
        if (failure.becomes !== undefined) statuses.set(hashHex, failure.becomes);
        return Promise.reject(failure.error);
      }
      const status = statuses.get(hashHex);
      if (status !== "Received") return refuse(`invoice is ${String(status)}`);
      if (sha256Hex(preimage) !== hashHex) return refuse("Hash mismatch");
      statuses.set(hashHex, "Paid");
      return Promise.resolve();
    },
    cancelHold(paymentHash) {
      const hashHex = hexOf(paymentHash);
      cancels.push(hashHex);
      const failure = cancelFailures.shift();
      if (failure !== undefined) {
        if (failure.becomes !== undefined) statuses.set(hashHex, failure.becomes);
        return Promise.reject(failure.error);
      }
      const status = statuses.get(hashHex);
      if (status !== "Open" && status !== "Received") return refuse(`invoice is ${String(status)}`);
      statuses.set(hashHex, "Cancelled");
      return Promise.resolve("Cancelled");
    },
  };
  return {
    node,
    statuses,
    settles,
    cancels,
    settleFailures,
    cancelFailures,
    createFailures,
    readFailures,
    overcharge,
    creations: () => creations,
  };
}

type Setup = {
  readonly fake: ReturnType<typeof fakeHoldNode>;
  readonly jobs: ImageJobs;
  readonly errors: unknown[];
  readonly rate: { ageMs: number };
  readonly generations: AbortSignal[];
  readonly open: (prompt?: string) => Promise<string>;
  readonly tokenOf: (hashHex: string) => string;
  readonly pay: (hashHex: string) => void;
};

const running: ImageJobs[] = [];

function setup(
  generate: ImageGenerator = () => Promise.resolve({ ok: PNG }),
  budget?: UsageLedger,
): Setup {
  const fake = fakeHoldNode();
  const errors: unknown[] = [];
  const rate = { ageMs: 0 };
  const generations: AbortSignal[] = [];
  const jobs = createImageJobs({
    node: fake.node,
    generator: (request, signal) => {
      generations.push(signal);
      return generate(request, signal);
    },
    f402RootKey: ROOT_KEY,
    // 1 US cent per CKB, observed now.
    quotes: createQuoteBook({
      prices: PLACEHOLDER_IMAGE_QUOTE_TABLE,
      rate: () => ({
        ckbRateMicroUsdCentsPerCkb: 1_000_000n,
        observedAtMs: Date.now() - rate.ageMs,
      }),
      feeRatePpm: 100_000n,
      now: () => Date.now(),
      maxRateAgeMs: 120_000,
      validitySec: 60,
      isSimulated: true,
    }),
    holdLimitMs: HOLD_LIMIT_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
    now: () => Date.now(),
    randomBytes: (size) => crypto.getRandomValues(new Uint8Array(size)),
    onError: (error) => errors.push(error),
    ...(budget === undefined ? {} : { budget }),
  });
  running.push(jobs);
  const tokens = new Map<string, string>();
  const open = async (prompt = "a cat"): Promise<string> => {
    const result = await jobs.challenge({ model: "test-image-model", prompt, bodyHash: prompt });
    if (!("ok" in result)) throw new Error(`no challenge: ${JSON.stringify(result)}`);
    const hash = result.ok.paymentHashHex.slice(2);
    tokens.set(hash, result.ok.token);
    return hash;
  };
  const tokenOf = (hashHex: string): string => tokens.get(hashHex) ?? "";
  const pay = (hashHex: string): void => {
    fake.statuses.set(hashHex, "Received");
  };
  return { fake, jobs, errors, rate, generations, open, tokenOf, pay };
}

const statusOf = (jobs: ImageJobs, hashHex: string): ImageJobStatusView | undefined =>
  jobs.status(hashHex);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const jobs of running.splice(0)) jobs.stop();
  vi.useRealTimers();
});

describe("createImageJobs", () => {
  it("settles a delivered image with the preimage of its hash, then shows delivered", async () => {
    const { fake, jobs, open, pay, errors } = setup();
    const hash = await open();
    expect(statusOf(jobs, hash)).toEqual({ status: "awaiting_payment" });
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.settles).toHaveLength(1);
    expect(sha256Hex(Buffer.from(fake.settles[0]?.preimageHex ?? "", "hex"))).toBe(hash);
    expect(fake.cancels).toEqual([]);
    expect(fake.statuses.get(hash)).toBe("Paid");
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered" });
    expect(errors).toEqual([]);
  });

  describe("daily caps", () => {
    const ledgerOf = (cap: number): UsageLedger =>
      createUsageLedger({
        limits: {
          freeTriesPerDevicePerDay: 5,
          freeTriesPerClientPerDay: 1000,
          freeTryDailyCap: 10,
          freeTryModel: "test-model",
          modelDailyCaps: new Map(),
          defaultModelDailyCap: cap,
          globalDailyCap: 100,
          maxDevicesPerDay: 10,
          unpaidChallengesPerClient: 100,
        },
      });
    const usedOf = (ledger: UsageLedger): number | undefined =>
      ledger.snapshot(Date.now(), 1).caps.models["test-image-model"]?.remaining;

    it("refuses a reached cap before the hold invoice, commits on delivery, releases when not charged", async () => {
      const ledger = ledgerOf(1);
      const { fake, jobs, open, pay } = setup(() => Promise.reject(new Error("down")), ledger);
      const request = { model: "test-image-model", prompt: "p", bodyHash: "b" };
      const hash = await open();
      const created = fake.statuses.size;
      expect(await jobs.challenge(request)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
      expect(fake.statuses.size).toBe(created);
      pay(hash);
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(statusOf(jobs, hash)?.status).toBe("not_charged");
      const nowMs = Date.now();
      expect(ledger.reserve("test-image-model", "next", nowMs + 1000, nowMs)).toEqual({ ok: true });
    });

    it("gives the unit back when an invoice above the quote is refused for an idempotent request", async () => {
      const ledger = ledgerOf(1);
      const { fake, jobs } = setup(undefined, ledger);
      const request = {
        model: "test-image-model",
        prompt: "p",
        bodyHash: "b",
        idempotencyKey: "k",
      };
      fake.overcharge.shannons = 1n;
      expect(await jobs.challenge(request)).toEqual({ refuse: "INVOICE_ABOVE_QUOTE" });
      fake.overcharge.shannons = 0n;
      expect(await jobs.challenge({ ...request, idempotencyKey: "k2" })).toHaveProperty("ok");
    });

    it("holds an unpaid unit only until the hold limit", async () => {
      const ledger = ledgerOf(1);
      const { jobs, open } = setup(undefined, ledger);
      await open();
      const next = { model: "test-image-model", prompt: "q", bodyHash: "q" };
      expect(await jobs.challenge(next)).toMatchObject({ refuse: "MODEL_CAP_REACHED" });
      await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
      expect(await jobs.challenge(next)).toHaveProperty("ok");
    });

    it("stops counting a paid image against its client while it is generated", async () => {
      const ledger = createUsageLedger({
        limits: {
          freeTriesPerDevicePerDay: 5,
          freeTriesPerClientPerDay: 1000,
          freeTryDailyCap: 10,
          freeTryModel: "test-model",
          modelDailyCaps: new Map(),
          defaultModelDailyCap: 10,
          globalDailyCap: 100,
          maxDevicesPerDay: 10,
          unpaidChallengesPerClient: 1,
        },
      });
      // The generation never finishes, so the paid job stays live.
      const { fake, jobs } = setup(() => new Promise(() => undefined), ledger);
      const first = await jobs.challenge({
        model: "test-image-model",
        prompt: "a",
        bodyHash: "a",
        client: "c",
      });
      if (!("ok" in first)) throw new Error("expected a challenge");
      const next = { model: "test-image-model", prompt: "b", bodyHash: "b", client: "c" };
      const refused = await jobs.challenge(next);
      expect(refused).toMatchObject({ refuse: "TOO_MANY_UNPAID" });
      // Told to wait until the unpaid invoice expires (plus a short margin), not for the hold limit.
      const resumesAtMs = "refuse" in refused ? (refused.resumesAtMs ?? 0) : 0;
      expect(resumesAtMs - Date.now()).toBeLessThanOrEqual(120_000 + 60_000);
      fake.statuses.set(first.ok.paymentHashHex.slice(2), "Received");
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(await jobs.challenge(next)).toHaveProperty("ok");
    });

    it("on a stop, cancels an undecided hold, releases its unit and resolves once all are final", async () => {
      const ledger = ledgerOf(1);
      const { fake, jobs, open } = setup(() => new Promise(() => undefined), ledger);
      const hash = await open();
      const drained = jobs.drain();
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4);
      await drained;
      expect(fake.cancels).toContain(hash);
      expect(statusOf(jobs, hash)).toMatchObject({
        status: "not_charged",
        reason: "SERVICE_STOPPING",
      });
      const nowMs = Date.now();
      expect(ledger.reserve("test-image-model", "next", nowMs + 1000, nowMs)).toEqual({ ok: true });
    });

    it("commits one unit when the image is delivered", async () => {
      const ledger = ledgerOf(1);
      const { jobs, open, pay } = setup(undefined, ledger);
      const hash = await open();
      pay(hash);
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(statusOf(jobs, hash)?.status).toBe("delivered");
      expect(usedOf(ledger)).toBe(0);
      expect(ledger.snapshot(Date.now(), 1).days[0]?.paidUses).toBe(1);
    });
  });

  it("cancels once and never settles when the generator throws", async () => {
    const { fake, jobs, open, pay } = setup(() => Promise.reject(new Error("provider down")));
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.cancels).toEqual([hash]);
    expect(fake.settles).toEqual([]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "GENERATION_FAILED" });
  });

  it("cancels with CONTENT_REFUSED when the provider refuses the prompt", async () => {
    const refused: GenerationResult = { refuse: "CONTENT_REFUSED" };
    const { fake, jobs, open, pay } = setup(() => Promise.resolve(refused));
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.cancels).toEqual([hash]);
    expect(fake.settles).toEqual([]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "CONTENT_REFUSED" });
  });

  it("aborts a stuck generation and cancels its hold exactly at the hold limit", async () => {
    const { fake, jobs, open, pay, generations } = setup(() => new Promise(() => undefined));
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS - 1);
    expect(statusOf(jobs, hash)).toEqual({ status: "generating" });
    expect(generations[0]?.aborted).toBe(false);
    expect(fake.cancels).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(generations[0]?.aborted).toBe(true);
    expect(fake.cancels).toEqual([hash]);
    expect(fake.statuses.get(hash)).toBe("Cancelled");
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "HOLD_LIMIT_REACHED" });
  });

  it("discards an image that arrives after the hold limit cancelled its hold", async () => {
    let deliver: (result: GenerationResult) => void = () => undefined;
    const late = new Promise<GenerationResult>((resolve) => (deliver = resolve));
    const { fake, jobs, open, pay } = setup(() => late);
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    deliver({ ok: PNG });
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.settles).toEqual([]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "HOLD_LIMIT_REACHED" });
  });

  it("cancels and never settles an empty image or one of a type not allowed", async () => {
    for (const image of [
      { bytes: new Uint8Array(0), mimeType: "image/png" },
      { bytes: PNG.bytes, mimeType: "image/svg+xml" },
    ]) {
      const result = { ok: image } as unknown as GenerationResult;
      const { fake, jobs, open, pay } = setup(() => Promise.resolve(result));
      const hash = await open();
      pay(hash);
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
      expect(fake.settles).toEqual([]);
      expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "GENERATION_FAILED" });
    }
  });

  it("does not generate before Received, and reports an expired unpaid invoice", async () => {
    const { fake, jobs, open, generations } = setup();
    const hash = await open();
    await vi.advanceTimersByTimeAsync(119_000);
    expect(generations).toEqual([]);
    fake.statuses.set(hash, "Expired");
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(generations).toEqual([]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "INVOICE_EXPIRED" });
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS);
    expect(fake.cancels).toEqual([]);
  });

  it("retries the same settle after a lost reply and stays unconfirmed until Paid", async () => {
    const { fake, jobs, open, pay } = setup();
    fake.settleFailures.push(lost());
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(statusOf(jobs, hash)).toEqual({ status: "unconfirmed" });
    expect(fake.settles).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fake.settles).toHaveLength(2);
    expect(fake.settles[1]).toEqual(fake.settles[0]);
    expect(fake.creations()).toBe(1);
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered" });
  });

  it("reports delivered without a second settle when the lost settle had landed", async () => {
    const { fake, jobs, open, pay } = setup();
    fake.settleFailures.push(lost("Paid"));
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.settles).toHaveLength(1);
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered" });
  });

  it("hands the image to a client holding the preimage while the settle is still confirming", async () => {
    const { fake, jobs, open, pay, tokenOf } = setup();
    fake.settleFailures.push(lost());
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(statusOf(jobs, hash)).toEqual({ status: "unconfirmed" });
    const preimage = fake.settles[0]?.preimageHex ?? "";
    // The preimage reaches the payer only once the hold is settled: it proves the payment.
    expect(jobs.content(`F402 ${tokenOf(hash)}:${preimage}`, hash)).toEqual({ ok: PNG });
  });

  it("retries the same cancel after a lost reply, unconfirmed until Cancelled", async () => {
    const { fake, jobs, open, pay } = setup(() => Promise.reject(new Error("provider down")));
    fake.cancelFailures.push(lost(), lost());
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(statusOf(jobs, hash)).toEqual({ status: "unconfirmed" });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fake.cancels).toEqual([hash, hash, hash]);
    expect(fake.settles).toEqual([]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "GENERATION_FAILED" });
  });

  it("shows not charged when a refused settle finds the hold cancelled", async () => {
    const { fake, jobs, open, pay } = setup();
    const refused = new FiberRpcError("RPC_ERROR", "Invoice is already cancelled");
    fake.settleFailures.push({ error: refused, becomes: "Cancelled" });
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(fake.settles).toHaveLength(1);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "GENERATION_FAILED" });
  });

  it("cancels an invoice still Open at the hold limit and shows nothing final before", async () => {
    const { fake, jobs, open } = setup();
    const hash = await open();
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS - 1);
    expect(statusOf(jobs, hash)).toEqual({ status: "awaiting_payment" });
    expect(fake.cancels).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(fake.cancels).toEqual([hash]);
    expect(statusOf(jobs, hash)).toEqual({ status: "not_charged", reason: "HOLD_LIMIT_REACHED" });
  });

  it("answers SERVICE_BUSY without creating an invoice beyond the live job cap", async () => {
    const { fake, jobs, open } = setup();
    for (let index = 0; index < MAX_LIVE_IMAGE_JOBS; index += 1)
      await open(`prompt ${String(index)}`);
    const result = await jobs.challenge({ model: "test-image-model", prompt: "x", bodyHash: "x" });
    expect(result).toEqual({ wait: "SERVICE_BUSY" });
    expect(fake.creations()).toBe(MAX_LIVE_IMAGE_JOBS);
  });

  it("returns the same challenge for the same Idempotency-Key and body", async () => {
    const { fake, jobs } = setup();
    const request = { model: "test-image-model", prompt: "p", bodyHash: "b", idempotencyKey: "k" };
    const first = await jobs.challenge(request);
    const second = await jobs.challenge(request);
    expect(second).toEqual(first);
    expect(fake.creations()).toBe(1);
    expect(await jobs.challenge({ ...request, bodyHash: "other" })).toEqual({
      refuse: "IDEMPOTENCY_KEY_REUSED",
    });
  });

  it("retries a lost invoice reply with the same invoice and quote after the rate went stale", async () => {
    const { fake, jobs, rate } = setup();
    const request = { model: "test-image-model", prompt: "p", bodyHash: "b", idempotencyKey: "k" };
    fake.createFailures.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    expect(await jobs.challenge(request)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    rate.ageMs = 120_000;
    const retried = await jobs.challenge(request);
    expect(retried).toMatchObject({
      ok: { priceShannons: 400_000_000n, feeShannons: 40_000_000n, totalShannons: 440_000_000n },
    });
    expect(fake.creations()).toBe(1);
    // The same key again is the same challenge, with the validity of the quote it was issued from.
    expect(await jobs.challenge(request)).toEqual(retried);
    // A fresh request on the stale rate is still refused.
    expect(await jobs.challenge({ ...request, idempotencyKey: "other" })).toEqual({
      refuse: "RATE_STALE",
    });
    expect(fake.creations()).toBe(1);
  });

  it("refuses an unknown model with MODEL_UNKNOWN and creates no invoice", async () => {
    const { fake, jobs } = setup();
    const result = await jobs.challenge({ model: "test-model", prompt: "p", bodyHash: "b" });
    expect(result).toEqual({ refuse: "MODEL_UNKNOWN" });
    expect(fake.creations()).toBe(0);
  });

  it("delivers the image when a settle retried past the limit lands first", async () => {
    const ready = (): Promise<GenerationResult> =>
      new Promise((resolve) =>
        setTimeout(() => {
          resolve({ ok: PNG });
        }, HOLD_LIMIT_MS - 1500),
      );
    const { fake, jobs, open, pay, tokenOf } = setup(ready);
    fake.settleFailures.push(lost(), lost());
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS + 500);
    expect(fake.settles).toHaveLength(2);
    expect(statusOf(jobs, hash)).toEqual({ status: "unconfirmed" });
    fake.statuses.set(hash, "Paid");
    await vi.advanceTimersByTimeAsync(5000);
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered" });
    const preimage = fake.settles[0]?.preimageHex ?? "";
    expect(jobs.content(`F402 ${tokenOf(hash)}:${preimage}`, hash)).toEqual({ ok: PNG });
  });

  it("forgets a key whose invoice creation surely failed, so its retry works", async () => {
    const { fake, jobs } = setup();
    fake.createFailures.push(new FiberRpcError("RPC_ERROR", "invalid amount"));
    const request = { model: "test-image-model", prompt: "p", bodyHash: "b", idempotencyKey: "k" };
    await expect(jobs.challenge(request)).rejects.toMatchObject({ code: "RPC_ERROR" });
    expect("ok" in (await jobs.challenge(request))).toBe(true);
  });

  it("keeps watching after one definite get_invoice error and delivers the image", async () => {
    const { fake, jobs, open, pay } = setup();
    const hash = await open();
    fake.readFailures.push(new FiberRpcError("RPC_ERROR", "temporarily refused"));
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered" });
  });

  it("counts the hold limit from the confirmed invoice, not from the first request", async () => {
    const { fake, jobs } = setup();
    fake.createFailures.push(new FiberRpcError("RPC_TIMEOUT", "no reply"));
    const request = { model: "test-image-model", prompt: "p", bodyHash: "b", idempotencyKey: "k" };
    expect(await jobs.challenge(request)).toEqual({ wait: "INVOICE_UNCONFIRMED" });
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS + 1);
    const result = await jobs.challenge(request);
    if (!("ok" in result)) throw new Error("expected a challenge");
    const hash = result.ok.paymentHashHex.slice(2);
    await vi.advanceTimersByTimeAsync(HOLD_LIMIT_MS - 1);
    expect(statusOf(jobs, hash)).toEqual({ status: "awaiting_payment" });
    expect(fake.cancels).toEqual([]);
  });

  it("refuses with TOKEN_JOB_MISMATCH a valid token and preimage of another image", async () => {
    const { fake, jobs, open, pay, tokenOf } = setup();
    const first = await open("first");
    const second = await open("second");
    pay(first);
    pay(second);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    const preimage = fake.settles.find((settle) => settle.hashHex === first)?.preimageHex ?? "";
    const authorization = `F402 ${tokenOf(first)}:${preimage}`;
    expect(jobs.content(authorization, first)).toEqual({ ok: PNG });
    expect(jobs.content(authorization, second)).toEqual({ refuse: "TOKEN_JOB_MISMATCH" });
  });

  it("labels a simulated image in its status and its content", async () => {
    const { fake, jobs, open, pay, tokenOf } = setup(() =>
      Promise.resolve({ ok: PNG, simulated: true }),
    );
    const hash = await open();
    pay(hash);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(statusOf(jobs, hash)).toEqual({ status: "delivered", simulated: true });
    const preimage = fake.settles[0]?.preimageHex ?? "";
    expect(jobs.content(`F402 ${tokenOf(hash)}:${preimage}`, hash)).toEqual({
      ok: PNG,
      simulated: true,
    });
  });
});

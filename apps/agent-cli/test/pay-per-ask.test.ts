import { formatF402Challenge, mintF402Token } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import { payPerAsk, type Payer, type PayOutcome } from "#src/pay-per-ask.ts";

const PAYMENT_HASH = new Uint8Array(32).fill(7);
const HASH_HEX = `0x${"07".repeat(32)}`;
const PREIMAGE = `0x${"ab".repeat(32)}`;
const INVOICE = "fibt1000example";
const TOKEN = mintF402Token({
  tokenId: new Uint8Array(16).fill(1),
  f402RootKey: new Uint8Array(32).fill(9),
  paymentHash: PAYMENT_HASH,
  model: "claude-haiku-5.5",
  outputCapTokens: 1024,
  priceShannons: 100n,
  expiresAtMs: Date.UTC(2030, 0, 1),
});

type Call = { readonly authorization: string | null; readonly body: string };

function service(answers: readonly Response[]) {
  const calls: Call[] = [];
  let index = 0;
  const fetch = (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push({
      authorization: headers.get("authorization"),
      body: typeof init.body === "string" ? init.body : "",
    });
    if (headers.get("authorization") === null) {
      return Promise.resolve(
        new Response(JSON.stringify({ priceShannons: "100", feeShannons: "10" }), {
          status: 402,
          headers: { "www-authenticate": formatF402Challenge({ token: TOKEN, invoice: INVOICE }) },
        }),
      );
    }
    const answer = answers[Math.min(index, answers.length - 1)];
    index += 1;
    return Promise.resolve(answer ?? new Response(null, { status: 503 }));
  };
  return { calls, fetch };
}

const answered = () =>
  new Response('{"delta":"Hel"}\n{"delta":"lo"}\n{"done":true,"model":"claude-haiku-5.5"}\n', {
    status: 200,
  });

function payer(outcome: PayOutcome, amount: bigint | undefined = 100n) {
  const paid: string[] = [];
  const checked: string[] = [];
  const port: Payer = {
    invoiceAmount: () => Promise.resolve(amount),
    pay: (invoice, hash) => {
      paid.push(`${invoice} ${hash}`);
      return Promise.resolve(outcome);
    },
    check: (hash) => {
      checked.push(hash);
      return Promise.resolve(outcome);
    },
  };
  return { port, paid, checked };
}

const PAID: PayOutcome = { paid: { preimageHex: PREIMAGE, feeShannons: 9n } };
const input = {
  serviceUrl: "https://svc.example/",
  model: "auto",
  prompt: "Hi",
  idempotencyKey: "k",
};

describe("payPerAsk", () => {
  it("pays the invoice once and asks again with the proof, then reads the answer and its model", async () => {
    const svc = service([answered()]);
    const node = payer(PAID);
    const result = await payPerAsk({ ...input, maxTotalShannons: 110n }, node.port, svc.fetch);
    expect(result).toEqual({
      ok: {
        answer: "Hello",
        receipt: {
          model: "claude-haiku-5.5",
          priceShannons: 100n,
          feeShannons: 9n,
          paymentHash: HASH_HEX,
        },
      },
    });
    expect(node.paid).toEqual([`${INVOICE} ${HASH_HEX}`]);
    expect(svc.calls[1]?.authorization).toBe(`F402 ${TOKEN}:${"ab".repeat(32)}`);
    expect(svc.calls[1]?.body).toBe(svc.calls[0]?.body);
  });

  it("reports the routing fee the node paid, even when it paid none", async () => {
    const direct = payer({ paid: { preimageHex: PREIMAGE, feeShannons: 0n } });
    const result = await payPerAsk(
      { ...input, maxTotalShannons: 110n },
      direct.port,
      service([answered()]).fetch,
    );
    expect(result).toMatchObject({ ok: { receipt: { feeShannons: 0n } } });
  });

  it("pays nothing above the caller's maximum, or when the invoice asks more than the quote", async () => {
    const tooDear = payer(PAID);
    expect(
      await payPerAsk({ ...input, maxTotalShannons: 109n }, tooDear.port, service([]).fetch),
    ).toMatchObject({ refused: "ABOVE_MAX" });
    expect(tooDear.paid).toEqual([]);
    const inflated = payer(PAID, 101n);
    expect(
      await payPerAsk({ ...input, maxTotalShannons: 1000n }, inflated.port, service([]).fetch),
    ).toMatchObject({ refused: "INVOICE_ABOVE_QUOTE" });
    expect(inflated.paid).toEqual([]);
  });

  it("never pays twice: an unconfirmed payment gives a token, and a resume only checks it", async () => {
    const unsure = payer({ unknown: true });
    const first = await payPerAsk(
      { ...input, maxTotalShannons: 1000n },
      unsure.port,
      service([]).fetch,
    );
    expect(first).toEqual({ unconfirmed: { token: TOKEN, paymentHash: HASH_HEX } });
    const later = payer(PAID);
    const svc = service([answered()]);
    const resumed = await payPerAsk(
      { ...input, maxTotalShannons: 1000n, resumeToken: TOKEN },
      later.port,
      svc.fetch,
    );
    expect(resumed).toMatchObject({ ok: { answer: "Hello" } });
    expect(later.paid).toEqual([]);
    expect(later.checked).toEqual([HASH_HEX]);
    expect(svc.calls.every((call) => call.authorization !== null)).toBe(true);
  });

  it("reports a paid question the service did not answer, and a refusal before any price", async () => {
    const node = payer(PAID);
    const busy = service([new Response(null, { status: 503 })]);
    expect(await payPerAsk({ ...input, maxTotalShannons: 1000n }, node.port, busy.fetch)).toEqual({
      unanswered: { token: TOKEN, paymentHash: HASH_HEX },
    });
    expect(busy.calls).toHaveLength(4);
    const paused = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: "SERVICE_PAUSED", message: "Paused." }), {
          status: 503,
        }),
      );
    const idle = payer(PAID);
    expect(await payPerAsk({ ...input, maxTotalShannons: 1000n }, idle.port, paused)).toEqual({
      refused: "SERVICE_PAUSED",
      message: "Paused.",
    });
    expect(idle.paid).toEqual([]);
  });
});

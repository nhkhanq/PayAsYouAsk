import { describe, expect, it } from "vitest";
import { createServiceClient } from "#src/redeem/service-client.ts";

const SERVICE_URL = "https://service.example";
const ACCOUNT = "a".repeat(64);
const REDEMPTION = "1".repeat(64);
const HASH = `0x${"2".repeat(64)}`;
const TOPUP_BODY = {
  paymentHash: HASH,
  invoice: "fibt1example",
  amountShannons: "50000000000",
  valueUsdCents: "500",
  heldBy: "PayAsYouAsk",
};

type Call = { readonly url: string; readonly body: unknown };

// Fake service: answers each request with the next reply, in the shape of the service's routes.
function fakeFetch(...replies: readonly (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchStub = (url: string, init: { readonly body: string }): Promise<Response> => {
    calls.push({ url, body: JSON.parse(init.body) as unknown });
    const reply = replies[calls.length - 1] ?? new Error("no reply");
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  };
  return { calls, fetch: fetchStub as unknown as typeof fetch };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const clientWith = (...replies: readonly (Response | Error)[]) => {
  const fake = fakeFetch(...replies);
  return {
    ...fake,
    client: createServiceClient({ serviceUrl: SERVICE_URL, fetch: fake.fetch, timeoutMs: 1000 }),
  };
};

const request = { accountId: ACCOUNT, valueUsdCents: 500n, redemptionId: REDEMPTION };

describe("createServiceClient", () => {
  it("asks for a top-up with the value as a string and reads the invoice", async () => {
    const { client, calls } = clientWith(json(201, TOPUP_BODY));
    expect(await client.requestTopUp(request)).toEqual({
      ok: {
        paymentHashHex: HASH,
        invoice: "fibt1example",
        amountShannons: 50_000_000_000n,
        valueUsdCents: 500n,
      },
    });
    expect(calls).toEqual([
      {
        url: `${SERVICE_URL}/v1/credit/topups`,
        body: { accountId: ACCOUNT, valueUsdCents: "500", redemptionId: REDEMPTION },
      },
    ]);
  });

  it("passes on CREDIT_CAP_REACHED as a refusal", async () => {
    const { client } = clientWith(json(409, { error: "CREDIT_CAP_REACHED" }));
    expect(await client.requestTopUp(request)).toEqual({ refuse: "CREDIT_CAP_REACHED" });
  });

  it("treats no answer, a timeout, a 503 or an odd answer as unknown, not a refusal", async () => {
    const timeout = new DOMException("timed out", "TimeoutError");
    const { client } = clientWith(
      new TypeError("fetch failed"),
      timeout,
      json(503, { error: "INVOICE_UNCONFIRMED" }),
      json(201, { ...TOPUP_BODY, heldBy: "someone else" }),
      json(400, { error: "SOMETHING_NEW" }),
      new Response("not json", { status: 200 }),
    );
    const results = [];
    for (let index = 0; index < 6; index += 1) results.push(await client.requestTopUp(request));
    expect(results).toEqual([
      { unknown: "TypeError" },
      { unknown: "TimeoutError" },
      { unknown: "INVOICE_UNCONFIRMED" },
      { unknown: "HTTP_201" },
      { unknown: "SOMETHING_NEW" },
      { unknown: "SyntaxError" },
    ]);
  });

  it("confirms a top-up and reads the balance", async () => {
    const { client, calls } = clientWith(
      json(200, { status: "credited", balanceUsdMicros: "5000000", heldBy: "PayAsYouAsk" }),
    );
    expect(await client.confirmTopUp(HASH)).toEqual({ ok: { balanceUsdMicros: 5_000_000n } });
    expect(calls[0]?.url).toBe(`${SERVICE_URL}/v1/credit/topups/${HASH}/confirm`);
  });

  it("passes on TOPUP_NOT_PAID, and treats PAYMENT_UNCONFIRMED as unknown", async () => {
    const { client } = clientWith(
      json(409, { error: "TOPUP_NOT_PAID" }),
      json(503, { error: "PAYMENT_UNCONFIRMED" }),
    );
    expect(await client.confirmTopUp(HASH)).toEqual({ refuse: "TOPUP_NOT_PAID" });
    expect(await client.confirmTopUp(HASH)).toEqual({ unknown: "PAYMENT_UNCONFIRMED" });
  });
});

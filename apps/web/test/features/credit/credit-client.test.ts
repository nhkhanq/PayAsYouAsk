import { describe, expect, it } from "vitest";
import {
  getCredit,
  getCreditQuotes,
  makeCreditImage,
  sendCreditChat,
} from "#src/features/credit/credit-client.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

const CREDIT_KEY = "A".repeat(43);

type Call = { readonly url: string; readonly init: RequestInit };

function answering(response: () => Response): { fetchFn: FetchFn; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn: FetchFn = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(response());
  };
  return { fetchFn, calls };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

function streamOf(lines: readonly unknown[]): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
      controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

const CREDIT = {
  heldBy: "PayAsYouAsk",
  balanceUsdMicros: "96",
  reservedUsdMicros: "0",
  pendingTopUpUsdMicros: "0",
  capUsdCents: "2000",
  history: [
    { kind: "use", amountUsdMicros: "4", model: "m", atMs: 5, balanceAfterUsdMicros: "96" },
  ],
  simulated: true,
};

describe("getCredit", () => {
  it("sends the credit key and reads the balance and history", async () => {
    const { fetchFn, calls } = answering(() => json(200, CREDIT));
    const result = await getCredit(fetchFn, CREDIT_KEY);
    expect(result).toMatchObject({ ok: { balanceUsdMicros: 96n, isSimulated: true } });
    expect(new Headers(calls[0]?.init.headers).get("authorization")).toBe(`Credit ${CREDIT_KEY}`);
  });

  it("reads an account that was never credited as no credit yet", async () => {
    const { fetchFn } = answering(() => json(401, { error: "CREDIT_ACCOUNT_UNKNOWN" }));
    expect(await getCredit(fetchFn, CREDIT_KEY)).toEqual({ noCredit: true });
  });

  it("answers unavailable to malformed amounts", async () => {
    const { fetchFn } = answering(() => json(200, { ...CREDIT, balanceUsdMicros: 96 }));
    expect(await getCredit(fetchFn, CREDIT_KEY)).toEqual({ unavailable: "SERVICE_UNAVAILABLE" });
  });
});

describe("sendCreditChat", () => {
  const send = (fetchFn: FetchFn, deltas: string[] = []) =>
    sendCreditChat(fetchFn, CREDIT_KEY, { model: "m", prompt: "hi" }, (text) => deltas.push(text));

  it("is paid from credit only on the done line, with its charged amount", async () => {
    const deltas: string[] = [];
    const { fetchFn } = answering(() =>
      streamOf([
        { delta: "Hel" },
        { delta: "lo" },
        { done: true, model: "m", chargedUsdMicros: "1", heldBy: "PayAsYouAsk" },
      ]),
    );
    expect(await send(fetchFn, deltas)).toEqual({
      paid: { chargedUsdMicros: 1n, isSimulated: false },
    });
    expect(deltas.join("")).toBe("Hello");
  });

  it("is not charged when the answer is interrupted", async () => {
    const { fetchFn } = answering(() =>
      streamOf([{ delta: "Hel" }, { error: "ANSWER_INTERRUPTED", notCharged: true }]),
    );
    expect(await send(fetchFn)).toEqual({ notCharged: "ANSWER_INTERRUPTED" });
  });

  it("is not charged when the credit is too low", async () => {
    const { fetchFn } = answering(() => json(402, { error: "CREDIT_INSUFFICIENT" }));
    expect(await send(fetchFn)).toEqual({ notCharged: "CREDIT_INSUFFICIENT" });
  });

  it("can't confirm a stream that ends without a last line", async () => {
    const { fetchFn } = answering(() => streamOf([{ delta: "Hel" }]));
    expect(await send(fetchFn)).toEqual({ unconfirmed: true });
  });
});

describe("getCreditQuotes", () => {
  it("reads each model's kind, a model without one being a chat model", async () => {
    const { fetchFn } = answering(() =>
      json(200, {
        simulated: false,
        quotes: [
          { model: "fast-chat", kind: "chat", priceUsdMicros: "1200" },
          { model: "fast-image", kind: "image", priceUsdMicros: "10800" },
          {
            model: "clip",
            kind: "image",
            media: "video",
            videoSeconds: 4,
            priceUsdMicros: "96000",
          },
          { model: "old", priceUsdMicros: "10000" },
        ],
      }),
    );
    expect(await getCreditQuotes(fetchFn)).toMatchObject({
      ok: [
        { model: "fast-chat", kind: "chat", priceUsdMicros: 1_200n },
        { model: "fast-image", kind: "image", priceUsdMicros: 10_800n },
        // Credit images are pictures only: a video is told apart so it is never taken for one.
        { model: "clip", kind: "video", priceUsdMicros: 96_000n },
        { model: "old", kind: "chat" },
      ],
    });
  });
});

describe("makeCreditImage", () => {
  it("is delivered and paid from credit with the charged header", async () => {
    const { fetchFn, calls } = answering(
      () =>
        new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { "content-type": "image/png", "x-credit-charged-usd-micros": "10800" },
        }),
    );
    const result = await makeCreditImage(fetchFn, CREDIT_KEY, {
      model: "fast-image",
      prompt: "a cat",
    });
    expect(result).toMatchObject({ paid: { chargedUsdMicros: 10_800n, isSimulated: false } });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      model: "fast-image",
      prompt: "a cat",
    });
  });

  it.each([
    [422, "CONTENT_REFUSED"],
    [503, "IMAGE_NOT_DELIVERED"],
  ])("is not charged on %i %s", async (status, code) => {
    const { fetchFn } = answering(() => json(status, { error: code }));
    expect(
      await makeCreditImage(fetchFn, CREDIT_KEY, { model: "fast-image", prompt: "a cat" }),
    ).toEqual({ notCharged: code });
  });

  it("can't confirm when the request fails", async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(
      await makeCreditImage(fetchFn, CREDIT_KEY, { model: "fast-image", prompt: "a cat" }),
    ).toEqual({ unconfirmed: true });
  });
});

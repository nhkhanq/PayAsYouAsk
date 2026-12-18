import { describe, expect, it } from "vitest";
import {
  fetchQuotes,
  readChatLines,
  requestChat,
  type ChatLine,
} from "#src/shared/api/service-client.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

const TOKEN = "ab".repeat(40);
const INVOICE = "fibt1example0invoice";
const REQUEST = { model: "fast-chat", prompt: "Hello", idempotencyKey: "message-1" };

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(lines: AsyncIterable<ChatLine>): Promise<ChatLine[]> {
  const read: ChatLine[] = [];
  for await (const line of lines) read.push(line);
  return read;
}

describe("requestChat", () => {
  it("reads a 402 into the token, the invoice and bigint amounts", async () => {
    const fetchFn: FetchFn = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: "PAYMENT_REQUIRED",
            priceShannons: "1500000000",
            feeShannons: "30000000",
            totalShannons: "1530000000",
            validUntilMs: 1_800_000_000_000,
          }),
          {
            status: 402,
            headers: { "www-authenticate": `F402 token="${TOKEN}", invoice="${INVOICE}"` },
          },
        ),
      );
    expect(await requestChat(fetchFn, "/service", REQUEST)).toEqual({
      challenge: {
        token: TOKEN,
        invoice: INVOICE,
        priceShannons: 1_500_000_000n,
        feeShannons: 30_000_000n,
        validUntilMs: 1_800_000_000_000,
      },
    });
  });

  it("turns a thrown fetch into unavailable", async () => {
    const fetchFn: FetchFn = () => Promise.reject(new TypeError("offline"));
    expect(await requestChat(fetchFn, "/service", REQUEST)).toEqual({
      unavailable: "SERVICE_UNAVAILABLE",
    });
  });

  it("reads a 503 ANSWER_UNAVAILABLE as unavailable with that code", async () => {
    const body = JSON.stringify({ error: "ANSWER_UNAVAILABLE" });
    const fetchFn: FetchFn = () => Promise.resolve(new Response(body, { status: 503 }));
    expect(await requestChat(fetchFn, "/service", { ...REQUEST, authorization: "F402 x" })).toEqual(
      { unavailable: "ANSWER_UNAVAILABLE" },
    );
  });

  it.each([
    [{ error: "CONTENT_REFUSED", category: "self-harm" }, "self-harm"],
    [{ error: "CONTENT_REFUSED", category: "<b>new</b>" }, "other"],
  ])("reads a 422 CONTENT_REFUSED with its category", async (body, category) => {
    const reply = JSON.stringify(body);
    const fetchFn: FetchFn = () => Promise.resolve(new Response(reply, { status: 422 }));
    expect(await requestChat(fetchFn, "/service", REQUEST)).toEqual({ contentRefused: category });
  });

  it("reads a 401 refusal by its code", async () => {
    const body = JSON.stringify({ error: "TOKEN_REUSED" });
    const fetchFn: FetchFn = () => Promise.resolve(new Response(body, { status: 401 }));
    expect(await requestChat(fetchFn, "/service", REQUEST)).toEqual({ refuse: "TOKEN_REUSED" });
  });
});

describe("readChatLines", () => {
  it("reads NDJSON lines split across chunks", async () => {
    const body = streamOf([
      '{"delta":"Hel',
      'lo"}\n{"delta":" there"}\n{"done":true,',
      '"simulated":true}\n',
    ]);
    expect(await collect(readChatLines(body))).toEqual([
      { delta: "Hello" },
      { delta: " there" },
      { done: true, isSimulated: true },
    ]);
  });

  it("reads the model that answered from the done line, as Auto needs", async () => {
    const body = streamOf(['{"delta":"Hi"}\n{"done":true,"model":"claude-haiku-5.5"}\n']);
    expect(await collect(readChatLines(body))).toEqual([
      { delta: "Hi" },
      { done: true, isSimulated: false, model: "claude-haiku-5.5" },
    ]);
  });

  it("marks an answer the output cap cut short", async () => {
    const body = streamOf(['{"delta":"Hi"}\n{"done":true,"finishReason":"length"}\n']);
    expect(await collect(readChatLines(body))).toEqual([
      { delta: "Hi" },
      { done: true, isSimulated: false, isCut: true },
    ]);
  });

  it("ends with an interruption when the stream stops before done", async () => {
    expect(await collect(readChatLines(streamOf(['{"delta":"Hi"}\n'])))).toEqual([
      { delta: "Hi" },
      { interrupted: true },
    ]);
  });
});

describe("fetchQuotes", () => {
  it("reads a video's length, sold on the image path, and gives none to other models", async () => {
    const quote = (fields: Record<string, unknown>) => ({
      priceUsdMicros: "1000",
      priceShannons: "10",
      feeShannons: "1",
      validUntilMs: 1_800_000_060_000,
      ...fields,
    });
    const fetchFn: FetchFn = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            simulated: false,
            quotes: [
              quote({ model: "flux", kind: "image" }),
              quote({ model: "veo-3.1-lite", kind: "image", media: "video", videoSeconds: 4 }),
              quote({ model: "odd", kind: "image", media: "video", videoSeconds: "4" }),
            ],
          }),
          { status: 200 },
        ),
      );
    const result = await fetchQuotes(fetchFn, "https://service.example");
    if (!("ok" in result)) throw new Error("expected quotes");
    const [image, video, odd] = result.ok.quotes;
    expect(image).not.toHaveProperty("videoSeconds");
    expect(video).toMatchObject({ model: "veo-3.1-lite", kind: "image", videoSeconds: 4 });
    // A length that is not a whole number of seconds is not shown as one.
    expect(odd).not.toHaveProperty("videoSeconds");
  });
});

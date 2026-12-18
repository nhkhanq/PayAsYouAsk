import { describe, expect, it } from "vitest";
import {
  createOpenRouterVideoGenerator,
  isMp4,
  VideoProviderError,
  type VideoRoute,
} from "#src/media/openrouter-video-generator.ts";
import { openRouterVideo } from "#src/media/video-models.ts";

const KEY = "sk-or-test-video-key";
const MODEL = openRouterVideo("veo-3.1-lite", "google/veo-3.1-lite", 50_000n, {
  durationSec: 4,
  resolution: "720p",
  aspectRatio: "16:9",
  generateAudio: true,
});
const ROUTES: ReadonlyMap<string, VideoRoute> = new Map([
  [MODEL.name, { model: MODEL, providerApiKey: KEY }],
]);
const REQUEST = { model: "veo-3.1-lite", prompt: "a private prompt: waves at dusk" };
// The smallest start of an MP4: a box size, then `ftyp`, then a brand.
const MP4 = new Uint8Array([
  0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0,
]);

type Call = { readonly url: string; readonly init: RequestInit };

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Answers each call in turn from `replies`, recording what was asked. */
function scripted(replies: readonly (() => Response)[]) {
  const calls: Call[] = [];
  const fetchFn = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init: init ?? {} });
    const reply = replies[calls.length - 1];
    if (reply === undefined) throw new Error(`unexpected call ${String(calls.length)}: ${url}`);
    return Promise.resolve(reply());
  }) as typeof fetch;
  return { calls, fetchFn };
}

function generator(fetchFn: typeof fetch, costs: [string, number][] = []) {
  return createOpenRouterVideoGenerator({
    models: ROUTES,
    fetch: fetchFn,
    pollIntervalMs: 1,
    sleep: () => Promise.resolve(),
    onCost: (model, costUsd) => costs.push([model, costUsd]),
  });
}

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
}

describe("createOpenRouterVideoGenerator", () => {
  it("starts a job for the fixed clip, polls it, then returns the checked MP4 and its cost", async () => {
    const costs: [string, number][] = [];
    const { calls, fetchFn } = scripted([
      () =>
        json(
          { id: "job-abc123", polling_url: "https://elsewhere.example/x", status: "pending" },
          202,
        ),
      () => json({ id: "job-abc123", status: "in_progress", progress: 40 }),
      () => json({ id: "job-abc123", status: "completed", usage: { cost: 0.2 } }),
      () => new Response(MP4, { status: 200, headers: { "content-type": "video/mp4" } }),
    ]);
    const result = await generator(fetchFn, costs)(REQUEST, new AbortController().signal);
    expect(result).toEqual({ ok: { bytes: MP4, mimeType: "video/mp4" } });
    expect(costs).toEqual([["veo-3.1-lite", 0.2]]);
    expect(calls.map((call) => call.url)).toEqual([
      "https://openrouter.ai/api/v1/videos",
      // Never the polling_url the answer named: the key goes only to the configured host.
      "https://openrouter.ai/api/v1/videos/job-abc123",
      "https://openrouter.ai/api/v1/videos/job-abc123",
      "https://openrouter.ai/api/v1/videos/job-abc123/content?index=0",
    ]);
    for (const call of calls) {
      expect(new Headers(call.init.headers).get("authorization")).toBe(`Bearer ${KEY}`);
    }
    expect(calls[0]?.init.redirect).toBe("error");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      model: "google/veo-3.1-lite",
      prompt: REQUEST.prompt,
      duration: 4,
      resolution: "720p",
      aspect_ratio: "16:9",
      generate_audio: true,
    });
  });

  it("leaves generate_audio out for a model that does not set it", async () => {
    const silent = { ...MODEL, name: "silent", generateAudio: undefined };
    const { calls, fetchFn } = scripted([() => json({ error: "x" }, 400)]);
    const generate = createOpenRouterVideoGenerator({
      models: new Map([["silent", { model: silent, providerApiKey: KEY }]]),
      fetch: fetchFn,
      sleep: () => Promise.resolve(),
    });
    await failureOf(generate({ model: "silent", prompt: "p" }, new AbortController().signal));
    expect(JSON.parse(calls[0]?.init.body as string)).not.toHaveProperty("generate_audio");
  });

  it("reports a job failed by moderation as refused, so the hold is cancelled", async () => {
    const { fetchFn } = scripted([
      () => json({ id: "job-1" }, 202),
      () =>
        json({
          id: "job-1",
          status: "failed",
          error: "Generated video rejected by content moderation.",
        }),
    ]);
    expect(await generator(fetchFn)(REQUEST, new AbortController().signal)).toEqual({
      refuse: "CONTENT_REFUSED",
    });
  });

  it("fails a job that failed, was cancelled or expired, without saying why", async () => {
    for (const status of ["failed", "cancelled", "expired"]) {
      const { fetchFn } = scripted([
        () => json({ id: "job-1" }, 202),
        () => json({ id: "job-1", status, error: "upstream timeout" }),
      ]);
      const error = await failureOf(generator(fetchFn)(REQUEST, new AbortController().signal));
      expect(error).toBeInstanceOf(VideoProviderError);
      expect((error as VideoProviderError).code).toBe("VIDEO_JOB_FAILED");
    }
  });

  it("fails on a refused submit with its status, never with the body or the prompt", async () => {
    const { fetchFn } = scripted([() => json({ error: { message: REQUEST.prompt } }, 403)]);
    const error = await failureOf(generator(fetchFn)(REQUEST, new AbortController().signal));
    expect(error).toMatchObject({ code: "VIDEO_PROVIDER_FAILED", httpStatus: 403 });
    expect(String(error)).not.toContain("waves");
    expect(String(error)).not.toContain(KEY);
  });

  it("refuses a job id that could steer the polling path", async () => {
    const { fetchFn } = scripted([() => json({ id: "../../keys" }, 202)]);
    const error = await failureOf(generator(fetchFn)(REQUEST, new AbortController().signal));
    expect(error).toMatchObject({ code: "VIDEO_RESPONSE_INVALID" });
  });

  it("polls again after a poll that could not be read, up to a limit", async () => {
    const { calls, fetchFn } = scripted([
      () => json({ id: "job-1" }, 202),
      () => json({}, 429),
      () => json({}, 503),
      () => json({ id: "job-1", status: "completed" }),
      () => new Response(MP4, { status: 200 }),
    ]);
    const result = await generator(fetchFn)(REQUEST, new AbortController().signal);
    expect("ok" in result).toBe(true);
    expect(calls).toHaveLength(5);

    const failing = scripted([
      () => json({ id: "job-1" }, 202),
      ...Array.from({ length: 5 }, () => () => json({}, 503)),
    ]);
    const error = await failureOf(
      generator(failing.fetchFn)(REQUEST, new AbortController().signal),
    );
    expect(error).toMatchObject({ code: "VIDEO_PROVIDER_FAILED", httpStatus: 503 });
  });

  it("refuses content that is not an MP4", async () => {
    const { fetchFn } = scripted([
      () => json({ id: "job-1" }, 202),
      () => json({ id: "job-1", status: "completed" }),
      () => new Response("<html>not a video</html>", { status: 200 }),
    ]);
    const error = await failureOf(generator(fetchFn)(REQUEST, new AbortController().signal));
    expect(error).toMatchObject({ code: "VIDEO_RESPONSE_INVALID" });
  });

  it("stops polling when the hold limit aborts the job", async () => {
    const controller = new AbortController();
    const { fetchFn } = scripted([() => json({ id: "job-1" }, 202)]);
    const generate = createOpenRouterVideoGenerator({
      models: ROUTES,
      fetch: fetchFn,
      sleep: (_ms, signal) => {
        controller.abort(new Error("hold limit"));
        return Promise.reject(signal.reason as Error);
      },
    });
    const error = await failureOf(generate(REQUEST, controller.signal));
    expect(String(error)).toContain("hold limit");
  });

  it("refuses a model it has no route for", async () => {
    const { fetchFn } = scripted([]);
    const error = await failureOf(
      generator(fetchFn)({ model: "unknown", prompt: "p" }, new AbortController().signal),
    );
    expect(error).toMatchObject({ code: "VIDEO_MODEL_UNKNOWN" });
  });
});

describe("isMp4", () => {
  it("knows an MP4 by its ftyp box, and nothing else", () => {
    expect(isMp4(MP4)).toBe(true);
    expect(isMp4(new TextEncoder().encode("GIF89a........"))).toBe(false);
    expect(isMp4(new Uint8Array(4))).toBe(false);
  });
});

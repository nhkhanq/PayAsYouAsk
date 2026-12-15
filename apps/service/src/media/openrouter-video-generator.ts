// Videos from OpenRouter's asynchronous video API, delivered on the image path: the hold is settled
// only when the clip has been downloaded and checked, and cancelled on any failure or refusal.
// POST /videos starts a job, GET /videos/{id} polls it, GET /videos/{id}/content streams the MP4
// (OpenRouter's video generation guide and API reference, read 2026-12-14; not a local source).
import type { ImageGenerator } from "#src/media/image-generator.ts";
import type { VideoModel } from "#src/media/video-models.ts";

// A 4-second 720p clip is a few megabytes; this bounds a broken or hostile answer.
export const VIDEO_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;
// The guide asks for a poll every 10 to 30 seconds.
export const DEFAULT_VIDEO_POLL_INTERVAL_MS = 10_000;
// Polls in a row that may fail (network, 429, 5xx) before the job is given up as failed.
const MAX_POLL_FAILURES = 5;
const JSON_MAX_BYTES = 256 * 1024;
const JOB_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
// How a failed job names a refusal; any other failure is GENERATION_FAILED.
const REFUSED_PATTERN = /moderat|safety|policy|refus|flagged/i;

export type VideoRoute = { readonly model: VideoModel; readonly providerApiKey: string };

/** Its message is fixed text: never the provider's body, the prompt or the key. */
export class VideoProviderError extends Error {
  override readonly name = "VideoProviderError";
  readonly code:
    "VIDEO_PROVIDER_FAILED" | "VIDEO_RESPONSE_INVALID" | "VIDEO_MODEL_UNKNOWN" | "VIDEO_JOB_FAILED";
  readonly httpStatus: number | undefined;

  constructor(
    code: VideoProviderError["code"],
    options: { readonly httpStatus?: number; readonly cause?: unknown } = {},
  ) {
    super(
      options.httpStatus === undefined ? code : `${code} (HTTP ${String(options.httpStatus)})`,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.code = code;
    this.httpStatus = options.httpStatus;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readBounded(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (response.body === null) throw new VideoProviderError("VIDEO_RESPONSE_INVALID");
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream, so an oversized answer is not read further.
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new VideoProviderError("VIDEO_RESPONSE_INVALID");
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const bytes = await readBounded(response, JSON_MAX_BYTES);
  let body: unknown;
  try {
    body = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch (error) {
    throw new VideoProviderError("VIDEO_RESPONSE_INVALID", { cause: error });
  }
  if (!isRecord(body)) throw new VideoProviderError("VIDEO_RESPONSE_INVALID");
  return body;
}

/** An MP4 starts with a box whose type, at bytes 4 to 7, is `ftyp`. */
export function isMp4(bytes: Uint8Array): boolean {
  return (
    bytes.length > 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  );
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

type Polled =
  | { readonly done: { readonly costUsd: number | undefined } }
  | { readonly refused: true }
  | { readonly running: true };

function readPoll(body: Record<string, unknown>): Polled {
  const { status, error, usage } = body;
  if (status === "pending" || status === "in_progress") return { running: true };
  if (status === "completed") {
    const cost = isRecord(usage) ? usage.cost : undefined;
    return {
      done: { costUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : undefined },
    };
  }
  // Only a refusal is told apart; the error text itself is never logged or shown.
  if (status === "failed" && typeof error === "string" && REFUSED_PATTERN.test(error)) {
    return { refused: true };
  }
  throw new VideoProviderError("VIDEO_JOB_FAILED");
}

export function createOpenRouterVideoGenerator(options: {
  /** A map is read on every request, so models added to it later are served too. */
  readonly models: ReadonlyMap<string, VideoRoute>;
  readonly fetch: typeof fetch;
  readonly pollIntervalMs?: number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** What the provider billed, to check prices against: logged, never shown to users. */
  readonly onCost?: (model: string, costUsd: number) => void;
}): ImageGenerator {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_VIDEO_POLL_INTERVAL_MS;
  const sleep = options.sleep ?? defaultSleep;
  return async (request, signal) => {
    const route = options.models.get(request.model);
    if (route === undefined) throw new VideoProviderError("VIDEO_MODEL_UNKNOWN");
    const { model, providerApiKey } = route;
    const authorization = `Bearer ${providerApiKey}`;
    // A redirect could carry the key somewhere the operator did not configure.
    const submitted = await options.fetch(`${model.baseUrl}/videos`, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({
        model: model.providerModelId,
        prompt: request.prompt,
        duration: model.durationSec,
        resolution: model.resolution,
        aspect_ratio: model.aspectRatio,
        ...(model.generateAudio === undefined ? {} : { generate_audio: model.generateAudio }),
      }),
    });
    // The error body is never read: it may echo the prompt. A submit refused is never billed.
    if (!submitted.ok) {
      await submitted.body?.cancel();
      throw new VideoProviderError("VIDEO_PROVIDER_FAILED", { httpStatus: submitted.status });
    }
    const { id } = await readJson(submitted);
    if (typeof id !== "string" || !JOB_ID_PATTERN.test(id)) {
      throw new VideoProviderError("VIDEO_RESPONSE_INVALID");
    }
    // Polled at a path built here, never at the `polling_url` the answer names, so the key goes
    // only to the configured host.
    const jobUrl = `${model.baseUrl}/videos/${id}`;
    let failures = 0;
    let costUsd: number | undefined;
    for (;;) {
      await sleep(pollIntervalMs, signal);
      let polled: Polled;
      try {
        const response = await options.fetch(jobUrl, {
          redirect: "error",
          signal,
          headers: { authorization },
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new VideoProviderError("VIDEO_PROVIDER_FAILED", { httpStatus: response.status });
        }
        polled = readPoll(await readJson(response));
      } catch (error) {
        // A job that failed or was refused is final; a poll that could not be read is tried again.
        if (
          signal.aborted ||
          (error instanceof VideoProviderError && error.code !== "VIDEO_PROVIDER_FAILED")
        ) {
          throw error;
        }
        failures += 1;
        if (failures >= MAX_POLL_FAILURES) throw error;
        continue;
      }
      failures = 0;
      if ("refused" in polled) return { refuse: "CONTENT_REFUSED" };
      if ("done" in polled) {
        costUsd = polled.done.costUsd;
        break;
      }
    }
    if (costUsd !== undefined) options.onCost?.(request.model, costUsd);
    // The content endpoint may redirect to signed storage; fetch drops the key on a cross-origin
    // redirect.
    const content = await options.fetch(`${jobUrl}/content?index=0`, {
      redirect: "follow",
      signal,
      headers: { authorization },
    });
    if (!content.ok) {
      await content.body?.cancel();
      throw new VideoProviderError("VIDEO_PROVIDER_FAILED", { httpStatus: content.status });
    }
    const bytes = await readBounded(content, VIDEO_RESPONSE_MAX_BYTES);
    if (!isMp4(bytes)) throw new VideoProviderError("VIDEO_RESPONSE_INVALID");
    return { ok: { bytes, mimeType: "video/mp4" } };
  };
}

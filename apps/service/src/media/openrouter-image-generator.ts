import type { ImageGenerator, ImageMimeType } from "#src/media/image-generator.ts";
import type { ImageModel } from "#src/media/image-models.ts";

// A 1K JPEG is well under a megabyte; base64 and JSON add a third.
export const IMAGE_RESPONSE_MAX_BYTES = 16 * 1024 * 1024;

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Its message is fixed text: never the provider's body, the prompt or the key. */
export class ImageProviderError extends Error {
  override readonly name = "ImageProviderError";
  readonly code: "IMAGE_PROVIDER_FAILED" | "IMAGE_RESPONSE_INVALID" | "IMAGE_MODEL_UNKNOWN";
  readonly httpStatus: number | undefined;

  constructor(
    code: ImageProviderError["code"],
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
  typeof value === "object" && value !== null;

function startsWith(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  return prefix.every((byte, index) => bytes[offset + index] === byte);
}

// The bytes must be the format the provider names, so a page never shows something else.
function formatOf(bytes: Uint8Array): ImageMimeType | undefined {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  return undefined;
}

async function readBounded(response: Response): Promise<string> {
  if (response.body === null) throw new ImageProviderError("IMAGE_RESPONSE_INVALID");
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream, so an oversized answer is not read further.
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > IMAGE_RESPONSE_MAX_BYTES) throw new ImageProviderError("IMAGE_RESPONSE_INVALID");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// The Images API answer: `data[0].b64_json` and `data[0].media_type`, with `usage.cost` in US
// dollars (OpenRouter's image generation docs). Checked by `smoke:image`, not by a local source.
function readImage(text: string): {
  readonly bytes: Uint8Array;
  readonly mimeType: ImageMimeType;
  readonly costUsd: number | undefined;
} {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new ImageProviderError("IMAGE_RESPONSE_INVALID", { cause: error });
  }
  const data = isRecord(body) ? body.data : undefined;
  const item: unknown = Array.isArray(data) ? (data as unknown[])[0] : undefined;
  const encoded = isRecord(item) ? item.b64_json : undefined;
  if (typeof encoded !== "string" || !BASE64_PATTERN.test(encoded)) {
    throw new ImageProviderError("IMAGE_RESPONSE_INVALID");
  }
  const bytes = new Uint8Array(Buffer.from(encoded, "base64"));
  const sniffed = formatOf(bytes);
  const named = isRecord(item) ? item.media_type : undefined;
  if (sniffed === undefined || (named !== undefined && named !== sniffed)) {
    throw new ImageProviderError("IMAGE_RESPONSE_INVALID");
  }
  const usage = isRecord(body) ? body.usage : undefined;
  const cost = isRecord(usage) ? usage.cost : undefined;
  return {
    bytes,
    mimeType: sniffed,
    costUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : undefined,
  };
}

/** Any failure throws, so the hold is cancelled or the credit released: nothing is charged. */
export type ImageRoute = { readonly model: ImageModel; readonly providerApiKey: string };

export function createOpenRouterImageGenerator(options: {
  /** A map is read on every request, so models added to it later are served too. */
  readonly models: readonly ImageRoute[] | ReadonlyMap<string, ImageRoute>;
  readonly fetch: typeof fetch;
  /** What the provider billed, to check prices against: logged, never shown to users. */
  readonly onCost?: (model: string, costUsd: number) => void;
}): ImageGenerator {
  const { models } = options;
  const routes: ReadonlyMap<string, ImageRoute> =
    models instanceof Map
      ? (models as ReadonlyMap<string, ImageRoute>)
      : new Map([...(models as readonly ImageRoute[])].map((entry) => [entry.model.name, entry]));
  return async (request, signal) => {
    const route = routes.get(request.model);
    if (route === undefined) throw new ImageProviderError("IMAGE_MODEL_UNKNOWN");
    const { model, providerApiKey } = route;
    const response = await options.fetch(`${model.baseUrl}/images`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${providerApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: model.providerModelId,
        prompt: request.prompt,
        n: 1,
        aspect_ratio: request.aspectRatio ?? "1:1",
        ...(model.resolution === undefined ? {} : { resolution: model.resolution }),
        ...(model.quality === undefined ? {} : { quality: model.quality }),
        ...(model.outputFormat === undefined ? {} : { output_format: model.outputFormat }),
        response_format: "b64_json",
      }),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ImageProviderError("IMAGE_PROVIDER_FAILED", { httpStatus: response.status });
    }
    const image = readImage(await readBounded(response));
    if (image.costUsd !== undefined) options.onCost?.(request.model, image.costUsd);
    return { ok: { bytes: image.bytes, mimeType: image.mimeType } };
  };
}

/** Sends each model to its generator: the simulated one, or a provider. */
export function routeImageGenerators(routes: ReadonlyMap<string, ImageGenerator>): ImageGenerator {
  return (request, signal) => {
    const generator = routes.get(request.model);
    if (generator === undefined) {
      return Promise.reject(new ImageProviderError("IMAGE_MODEL_UNKNOWN"));
    }
    return generator(request, signal);
  };
}

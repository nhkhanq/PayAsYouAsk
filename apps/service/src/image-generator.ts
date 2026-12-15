// A video is delivered on the same paid-on-delivery path as an image, so it is one more type here.
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "video/mp4"] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export type GeneratedImage = { readonly bytes: Uint8Array; readonly mimeType: ImageMimeType };
/**
 * The shapes offered: the ratios every image model here accepts, Recraft's five being the fewest
 * (OpenRouter image API, aspect_ratio, read 2026-12-14).
 */
export const IMAGE_ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4"] as const;
export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number];

export const isImageAspectRatio = (value: unknown): value is ImageAspectRatio =>
  typeof value === "string" && (IMAGE_ASPECT_RATIOS as readonly string[]).includes(value);

export type ImageRequest = {
  readonly model: string;
  readonly prompt: string;
  /** Square when left out. */
  readonly aspectRatio?: ImageAspectRatio;
};
export type GenerationResult =
  | { readonly ok: GeneratedImage; readonly simulated?: true }
  | { readonly refuse: "CONTENT_REFUSED" };
export type ImageGenerator = (
  request: ImageRequest,
  signal: AbortSignal,
) => Promise<GenerationResult>;

// Simulated: a fixed 1x1 PNG until the image providers are connected.
const SIMULATED_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA" +
  "60e6kgAAAABJRU5ErkJggg==";

export function createSimulatedImageGenerator(): ImageGenerator {
  return (_request, signal) => {
    signal.throwIfAborted();
    const bytes = new Uint8Array(Buffer.from(SIMULATED_PNG_BASE64, "base64"));
    return Promise.resolve({ ok: { bytes, mimeType: "image/png" }, simulated: true });
  };
}

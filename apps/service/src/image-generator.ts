// A video is delivered on the same paid-on-delivery path as an image, so it is one more type here.
export const IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "video/mp4"] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export type GeneratedImage = { readonly bytes: Uint8Array; readonly mimeType: ImageMimeType };
export type ImageRequest = { readonly model: string; readonly prompt: string };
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

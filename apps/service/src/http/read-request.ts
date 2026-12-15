import type { IncomingMessage } from "node:http";
import { isPromptWithinCap, PROMPT_MAX_BYTES } from "@payasyouask/core";
import { type ImageAspectRatio, isImageAspectRatio } from "#src/media/image-generator.ts";

export type ChatRequest = { readonly model: string; readonly prompt: string };
const BODY_MAX_BYTES = 16 * 1024;
export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export async function readBody(
  request: IncomingMessage,
  maxBytes: number = BODY_MAX_BYTES,
): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  let sizeBytes = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    sizeBytes += chunk.length;
    if (sizeBytes > maxBytes) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// A use is priced at its model's prompt cap, so a longer prompt is refused before anything is
// charged.
export function parseChatRequest(
  body: Buffer,
  promptMaxBytesOf: (model: string) => number = () => PROMPT_MAX_BYTES,
): ChatRequest | "BODY_INVALID" | "PROMPT_TOO_LONG" {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    // Not JSON is a client error, answered as BODY_INVALID.
    return "BODY_INVALID";
  }
  if (typeof parsed !== "object" || parsed === null) return "BODY_INVALID";
  const { model, prompt } = parsed as Record<string, unknown>;
  if (typeof model !== "string" || typeof prompt !== "string") return "BODY_INVALID";
  return isPromptWithinCap(prompt, promptMaxBytesOf(model)) ? { model, prompt } : "PROMPT_TOO_LONG";
}

/** The image's shape, if the body names one; part of the body, so bound to its request hash. */
export function aspectRatioOf(body: Buffer): ImageAspectRatio | undefined | "BODY_INVALID" {
  const parsed: unknown = JSON.parse(body.toString("utf8"));
  const value =
    typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>).aspectRatio
      : undefined;
  if (value === undefined) return undefined;
  return isImageAspectRatio(value) ? value : "BODY_INVALID";
}

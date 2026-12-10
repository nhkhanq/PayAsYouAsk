import { describe, expect, it } from "vitest";
import { createSimulatedChatProvider, type ChatChunk } from "#src/chat-provider.ts";

const REQUEST = { providerModelId: "test-model", prompt: "hi", maxOutputTokens: 1024 };

describe("createSimulatedChatProvider", () => {
  it("yields at least one delta, then finishes with stop", async () => {
    const chunks: ChatChunk[] = [];
    for await (const chunk of createSimulatedChatProvider()(
      REQUEST,
      new AbortController().signal,
    )) {
      chunks.push(chunk);
    }
    expect(chunks.filter((chunk) => "delta" in chunk).length).toBeGreaterThan(0);
    expect(chunks.at(-1)).toEqual({ finishReason: "stop" });
  });

  it("throws before yielding when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const iterator = createSimulatedChatProvider()(REQUEST, controller.signal)[
      Symbol.asyncIterator
    ]();
    await expect(iterator.next()).rejects.toThrow();
  });
});

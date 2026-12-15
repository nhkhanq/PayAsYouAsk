import { describe, expect, it } from "vitest";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const REQUEST = { model: "test-image-model", prompt: "a cat" };

describe("createSimulatedImageGenerator", () => {
  it("returns a PNG labelled as simulated", async () => {
    const result = await createSimulatedImageGenerator()(REQUEST, new AbortController().signal);
    if (!("ok" in result)) throw new Error("expected an image");
    expect(result.simulated).toBe(true);
    expect(result.ok.mimeType).toBe("image/png");
    expect([...result.ok.bytes.slice(0, 8)]).toEqual(PNG_SIGNATURE);
  });

  it("refuses to start once the signal is aborted", () => {
    const controller = new AbortController();
    controller.abort();
    expect(() => createSimulatedImageGenerator()(REQUEST, controller.signal)).toThrow();
  });
});

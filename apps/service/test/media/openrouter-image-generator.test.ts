import { describe, expect, it, vi } from "vitest";
import { createSimulatedImageGenerator } from "#src/media/image-generator.ts";
import { IMAGE_MODELS, type ImageModel } from "#src/media/image-models.ts";
import {
  createOpenRouterImageGenerator,
  IMAGE_RESPONSE_MAX_BYTES,
  ImageProviderError,
  routeImageGenerators,
} from "#src/media/openrouter-image-generator.ts";

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const KEY = "sk-test-key";
function firstModel(): ImageModel {
  const [model] = IMAGE_MODELS;
  if (model === undefined) throw new Error("expected an image model");
  return model;
}
const FAST = firstModel();

const reply = (body: unknown, status = 200): Response =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

const imageBody = (bytes: Uint8Array, extra: Record<string, unknown> = {}) => ({
  created: 1,
  data: [{ b64_json: Buffer.from(bytes).toString("base64"), ...extra }],
  usage: { cost: 0.009 },
});

function generatorWith(answer: Response | (() => Promise<Response>)) {
  const fetchMock = vi.fn(() => (answer instanceof Response ? Promise.resolve(answer) : answer()));
  const onCost = vi.fn();
  const generate = createOpenRouterImageGenerator({
    models: [{ model: FAST, providerApiKey: KEY }],
    fetch: fetchMock,
    onCost,
  });
  return { generate, fetchMock, onCost };
}

const run = (generate: ReturnType<typeof generatorWith>["generate"], model = FAST.name) =>
  generate({ model, prompt: "a red fox" }, new AbortController().signal);

describe("createOpenRouterImageGenerator", () => {
  it("asks the Images API for one image at the model's fixed resolution", async () => {
    const { generate, fetchMock } = generatorWith(reply(imageBody(JPEG)));
    await run(generate);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/images");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body as string)).toEqual({
      model: FAST.providerModelId,
      prompt: "a red fox",
      n: 1,
      resolution: FAST.resolution,
      aspect_ratio: "1:1",
      output_format: FAST.outputFormat,
      response_format: "b64_json",
    });
  });

  it("asks for the aspect ratio the user picked", async () => {
    const { generate, fetchMock } = generatorWith(reply(imageBody(JPEG)));
    await generate(
      { model: FAST.name, prompt: "a sky", aspectRatio: "16:9" },
      new AbortController().signal,
    );
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({ aspect_ratio: "16:9" });
  });

  it("leaves out output_format for a model that picks its own", async () => {
    const own: ImageModel = { ...FAST, name: "own-format", outputFormat: undefined };
    const fetchMock = vi.fn(() => Promise.resolve(reply(imageBody(PNG))));
    const generate = createOpenRouterImageGenerator({
      models: [{ model: own, providerApiKey: KEY }],
      fetch: fetchMock,
    });
    expect(await run(generate, own.name)).toEqual({ ok: { bytes: PNG, mimeType: "image/png" } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).not.toHaveProperty("output_format");
  });

  it("returns the decoded image with the format its bytes have, and reports the cost", async () => {
    const { generate, onCost } = generatorWith(
      reply(imageBody(JPEG, { media_type: "image/jpeg" })),
    );
    const result = await run(generate);
    expect(result).toEqual({ ok: { bytes: JPEG, mimeType: "image/jpeg" } });
    expect(onCost).toHaveBeenCalledWith(FAST.name, 0.009);
  });

  it("accepts an answer without a media type when the bytes are an image", async () => {
    const { generate } = generatorWith(reply(imageBody(PNG)));
    expect(await run(generate)).toEqual({ ok: { bytes: PNG, mimeType: "image/png" } });
  });

  it("throws on a provider error, so nothing is charged, without the body in the message", async () => {
    const { generate } = generatorWith(reply({ error: { message: KEY } }, 502));
    const error = await run(generate).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ImageProviderError);
    expect((error as ImageProviderError).httpStatus).toBe(502);
    expect((error as Error).message).not.toContain(KEY);
  });

  it("throws on an answer that is not an image", async () => {
    const cases: unknown[] = [
      "not json",
      {},
      { data: [] },
      { data: [{ url: "https://example.com/a.png" }] },
      { data: [{ b64_json: "!!!" }] },
      imageBody(Uint8Array.from([1, 2, 3, 4])),
      imageBody(JPEG, { media_type: "image/png" }),
    ];
    for (const body of cases) {
      const { generate } = generatorWith(reply(body));
      await expect(run(generate)).rejects.toBeInstanceOf(ImageProviderError);
    }
  });

  it("stops reading an answer above the size limit", async () => {
    const big = "a".repeat(IMAGE_RESPONSE_MAX_BYTES + 1);
    const { generate } = generatorWith(reply(big));
    await expect(run(generate)).rejects.toMatchObject({ code: "IMAGE_RESPONSE_INVALID" });
  });

  it("refuses a model it has no route for", async () => {
    const { generate, fetchMock } = generatorWith(reply(imageBody(JPEG)));
    await expect(run(generate, "test-image-model")).rejects.toMatchObject({
      code: "IMAGE_MODEL_UNKNOWN",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("routeImageGenerators", () => {
  it("sends each model to its own generator and refuses an unknown one", async () => {
    const generate = routeImageGenerators(
      new Map([["test-image-model", createSimulatedImageGenerator()]]),
    );
    const signal = new AbortController().signal;
    const simulated = await generate({ model: "test-image-model", prompt: "x" }, signal);
    expect("ok" in simulated && simulated.simulated).toBe(true);
    await expect(generate({ model: "other", prompt: "x" }, signal)).rejects.toBeInstanceOf(
      ImageProviderError,
    );
  });
});

import { describe, expect, it } from "vitest";
import { startupLogFields } from "#src/logging/startup-log.ts";

const CHAT_MODELS = [
  { name: "test-model", simulated: true },
  { name: "claude-haiku-5.5", simulated: false },
];
const IMAGE_MODELS = [{ name: "flux-3-klein", simulated: false }];

describe("startupLogFields", () => {
  it("labels prices real only when no offered model is simulated", () => {
    const real = [{ name: "claude-haiku-5.5", simulated: false }];
    expect(
      startupLogFields({
        host: "h",
        port: 1,
        isRateSimulated: false,
        chatModels: real,
        imageModels: IMAGE_MODELS,
      }),
    ).toMatchObject({
      simulated: false,
      chatModels: ["claude-haiku-5.5"],
      imageModels: ["flux-3-klein"],
    });
  });

  it("labels prices simulated even when the rate comes from a real source", () => {
    expect(
      startupLogFields({
        host: "h",
        port: 1,
        isRateSimulated: false,
        chatModels: CHAT_MODELS,
        imageModels: IMAGE_MODELS,
      }),
    ).toMatchObject({
      host: "h",
      port: 1,
      simulated: true,
      simulatedRate: false,
    });
  });

  it("labels the rate simulated when no source is configured", () => {
    expect(
      startupLogFields({
        host: "h",
        port: 1,
        isRateSimulated: true,
        chatModels: CHAT_MODELS,
        imageModels: IMAGE_MODELS,
      }),
    ).toMatchObject({
      simulated: true,
      simulatedRate: true,
    });
  });

  it("lists the offered chat models and which of them are simulated", () => {
    expect(
      startupLogFields({
        host: "h",
        port: 1,
        isRateSimulated: true,
        chatModels: CHAT_MODELS,
        imageModels: IMAGE_MODELS,
      }),
    ).toMatchObject({
      chatModels: ["test-model", "claude-haiku-5.5"],
      simulatedChatModels: ["test-model"],
    });
  });

  it("says whether prompts are checked, never with the moderation key", () => {
    const base = {
      host: "h",
      port: 1,
      isRateSimulated: true,
      chatModels: CHAT_MODELS,
      imageModels: IMAGE_MODELS,
    };
    const moderation = { baseUrl: "https://m.example", providerApiKey: "sk-secret" };
    expect(startupLogFields(base)).toMatchObject({ moderation: false });
    const fields = startupLogFields({ ...base, moderation });
    expect(fields).toMatchObject({ moderation: true });
    expect(JSON.stringify(fields)).not.toContain("sk-secret");
  });
});

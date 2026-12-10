import { describe, expect, it } from "vitest";
import { startupLogFields } from "#src/startup-log.ts";

const CHAT_MODELS = [
  { name: "test-model", simulated: true },
  { name: "fast-chat", simulated: false },
];

describe("startupLogFields", () => {
  it("labels prices simulated even when the rate comes from a real source", () => {
    expect(
      startupLogFields({ host: "h", port: 1, isRateSimulated: false, chatModels: CHAT_MODELS }),
    ).toMatchObject({
      host: "h",
      port: 1,
      simulated: true,
      simulatedRate: false,
    });
  });

  it("labels the rate simulated when no source is configured", () => {
    expect(
      startupLogFields({ host: "h", port: 1, isRateSimulated: true, chatModels: CHAT_MODELS }),
    ).toMatchObject({
      simulated: true,
      simulatedRate: true,
    });
  });

  it("lists the offered chat models and which of them are simulated", () => {
    expect(
      startupLogFields({ host: "h", port: 1, isRateSimulated: true, chatModels: CHAT_MODELS }),
    ).toMatchObject({
      chatModels: ["test-model", "fast-chat"],
      simulatedChatModels: ["test-model"],
    });
  });
});

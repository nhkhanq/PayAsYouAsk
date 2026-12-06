import { describe, expect, it } from "vitest";
import { startupLogFields } from "#src/startup-log.ts";

describe("startupLogFields", () => {
  it("labels prices simulated even when the rate comes from a real source", () => {
    expect(startupLogFields({ host: "h", port: 1, isRateSimulated: false })).toEqual({
      host: "h",
      port: 1,
      simulated: true,
      simulatedRate: false,
    });
  });

  it("labels the rate simulated when no source is configured", () => {
    expect(startupLogFields({ host: "h", port: 1, isRateSimulated: true })).toMatchObject({
      simulated: true,
      simulatedRate: true,
    });
  });
});

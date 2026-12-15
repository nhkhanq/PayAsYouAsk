import { describe, expect, it } from "vitest";
import { ratioFromPrompt } from "#src/features/images/aspect-ratio.ts";

describe("ratioFromPrompt", () => {
  it("reads a size in pixels as the closest shape offered", () => {
    expect(ratioFromPrompt("a sky 1920x1080 pixel")).toBe("16:9");
    expect(ratioFromPrompt("poster 1080 × 1920")).toBe("9:16");
    expect(ratioFromPrompt("1024*768 landscape")).toBe("4:3");
    expect(ratioFromPrompt("2560x1080 ultrawide")).toBe("16:9");
  });

  it("reads a ratio written as such", () => {
    expect(ratioFromPrompt("a cat, 3:4 portrait")).toBe("3:4");
  });

  it("names no shape when the prompt names no size", () => {
    expect(ratioFromPrompt("a red fox in the snow")).toBeUndefined();
  });
});

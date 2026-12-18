import { describe, expect, it } from "vitest";
import { classNames } from "#src/shared/lib/class-names.ts";

describe("classNames", () => {
  it("joins the class names that are present", () => {
    expect(classNames("badge", "sealed")).toBe("badge sealed");
  });

  it("skips missing and switched-off class names", () => {
    expect(classNames("seal", undefined, false, "", "isBroken")).toBe("seal isBroken");
  });
});

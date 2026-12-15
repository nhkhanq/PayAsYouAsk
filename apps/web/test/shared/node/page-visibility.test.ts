// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createPageVisibility } from "#src/shared/node/page-visibility.ts";

function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  Reflect.deleteProperty(document, "visibilityState");
});

describe("page visibility", () => {
  it("reads hidden and visible from document.visibilityState", () => {
    const visibility = createPageVisibility(document);
    setVisibility("hidden");
    expect(visibility.isHidden()).toBe(true);
    setVisibility("visible");
    expect(visibility.isHidden()).toBe(false);
  });

  it("notifies on visibilitychange and stops after unsubscribe", () => {
    const visibility = createPageVisibility(document);
    let changes = 0;
    const unsubscribe = visibility.subscribe(() => (changes += 1));
    setVisibility("hidden");
    expect(changes).toBe(1);
    unsubscribe();
    setVisibility("visible");
    expect(changes).toBe(1);
  });
});

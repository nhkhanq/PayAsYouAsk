import { describe, expect, it } from "vitest";
import config from "./vite.config.ts";

const resolved = config({ command: "serve", mode: "test" });

describe("web app headers", () => {
  it("isolates the dev server with Document-Isolation-Policy, so the browser node gets shared memory", () => {
    expect(resolved.server?.headers).toEqual({
      "Document-Isolation-Policy": "isolate-and-require-corp",
    });
  });

  it("isolates the production preview the same way", () => {
    expect(resolved.preview?.headers).toEqual({
      "Document-Isolation-Policy": "isolate-and-require-corp",
    });
  });

  it("never sends Cross-Origin-Opener-Policy, which cuts the wallet popup off from the page", () => {
    for (const headers of [resolved.server?.headers, resolved.preview?.headers]) {
      expect(Object.keys(headers ?? {}).map((name) => name.toLowerCase())).not.toContain(
        "cross-origin-opener-policy",
      );
    }
  });
});

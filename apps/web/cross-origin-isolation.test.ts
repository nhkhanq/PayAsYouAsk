import { describe, expect, it } from "vitest";
import { APP_PREVIEW_HEADERS } from "./cross-origin-isolation.ts";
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

describe("the built-app preview page", () => {
  it("gives the page no origin and no isolation, and lets only this site frame it", () => {
    const policy = APP_PREVIEW_HEADERS["Content-Security-Policy"];
    expect(policy).toMatch(/^sandbox allow-scripts /);
    expect(policy).not.toContain("allow-same-origin");
    expect(policy).toContain("frame-ancestors 'self'");
    expect(Object.keys(APP_PREVIEW_HEADERS)).not.toContain("Document-Isolation-Policy");
  });

  it("is served with those headers by the dev server and the production preview", () => {
    const names = (resolved.plugins ?? [])
      .flat()
      .map((plugin) =>
        plugin !== null && typeof plugin === "object" && "name" in plugin ? plugin.name : "",
      );
    expect(names).toContain("app-preview-headers");
  });
});

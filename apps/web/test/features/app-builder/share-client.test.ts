import { describe, expect, it } from "vitest";
import { shareApp } from "#src/features/app-builder/share-client.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";

const ORIGIN = "https://app.example";

const replyWith =
  (status: number, body: unknown, seen: { url?: string; init?: RequestInit } = {}): FetchFn =>
  (url, init) => {
    seen.url = url;
    seen.init = init;
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };

describe("shareApp", () => {
  it("posts the page and gives the link it is served at, through the page's own origin", async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const result = await shareApp(
      replyWith(201, { id: "abcdefghijklmnopqrstuv", expiresAtMs: 5 }, seen),
      ORIGIN,
      "<p>app</p>",
    );
    expect(result).toEqual({
      ok: { url: `${ORIGIN}/service/v1/shares/abcdefghijklmnopqrstuv`, expiresAtMs: 5 },
    });
    expect(seen.url).toBe("/service/v1/shares");
    expect(seen.init?.method).toBe("POST");
    expect(JSON.parse(seen.init?.body as string)).toEqual({ html: "<p>app</p>" });
  });

  it("reads a refusal by its code, and anything else as unavailable", async () => {
    expect(await shareApp(replyWith(429, { error: "SHARE_RATE_LIMITED" }), ORIGIN, "x")).toEqual({
      refuse: "SHARE_RATE_LIMITED",
    });
    expect(await shareApp(replyWith(201, { id: "../x", expiresAtMs: 5 }), ORIGIN, "x")).toEqual({
      unavailable: true,
    });
    const failing: FetchFn = () => Promise.reject(new Error("offline"));
    expect(await shareApp(failing, ORIGIN, "x")).toEqual({ unavailable: true });
  });
});

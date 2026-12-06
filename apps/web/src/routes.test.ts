import { describe, expect, it } from "vitest";
import { parseRoute, routeHref, ROUTES } from "#src/routes.ts";

describe("parseRoute", () => {
  it.each(["", "#", "#/"])("opens chat for the empty hash %j", (hash) => {
    expect(parseRoute(hash)).toBe("chat");
  });

  it.each(ROUTES)("recognises %s", (id) => {
    expect(parseRoute(routeHref(id))).toBe(id);
  });

  it("falls back to chat for an unknown route without throwing", () => {
    expect(parseRoute("#/nope")).toBe("chat");
  });

  it("ignores anything after the route name", () => {
    expect(parseRoute("#/wallet/extra?x=1")).toBe("wallet");
  });
});

import { describe, expect, it } from "vitest";
import { NAV_ROUTES, parseRoute, routeHref, ROUTES } from "#src/shared/routing/routes.ts";

describe("parseRoute", () => {
  it.each(["", "#", "#/", "#/home"])("opens the landing page for %j", (hash) => {
    expect(parseRoute(hash)).toBe("home");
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

  it("opens the redeem screen", () => {
    expect(parseRoute("#/redeem")).toBe("redeem");
  });

  it("opens the gift screen for a gift link and for the bare gift route", () => {
    expect(parseRoute("#/gift/PAYA-ABCD-EFGH")).toBe("gift");
    expect(parseRoute("#/gift")).toBe("gift");
  });
});

describe("NAV_ROUTES", () => {
  it("lists the screens of the navigation, without the gift and redeem screens", () => {
    expect(NAV_ROUTES).toEqual([
      "chat",
      "images",
      "agent",
      "build",
      "workspaces",
      "wallet",
      "help",
    ]);
    expect(ROUTES).toContain("gift");
    expect(ROUTES).toContain("redeem");
  });
});

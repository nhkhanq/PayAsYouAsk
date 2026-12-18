import { describe, expect, it } from "vitest";
import { NAV_ROUTES, parseRoute, pathOfHashLink, routeHref, ROUTES } from "#src/shared/routes.ts";

describe("parseRoute", () => {
  it.each(["/", "/index.html", "/home"])("opens the landing page for %j", (path) => {
    expect(parseRoute(path)).toBe("home");
  });

  it.each(ROUTES)("recognises %s, with or without a slash at the end", (id) => {
    expect(parseRoute(routeHref(id))).toBe(id);
    expect(parseRoute(`${routeHref(id)}/`)).toBe(id);
  });

  it.each(["/nope", "/chat/extra", "/Chat", "//chat", "/%E0%A4%A", "/not-found"])(
    "finds no page at %j",
    (path) => {
      expect(parseRoute(path)).toBe("notFound");
    },
  );
});

describe("pathOfHashLink", () => {
  it.each([
    ["#/", "/"],
    ["#/home", "/"],
    ["#/chat", "/chat"],
    ["#/wallet?x=1", "/wallet"],
    ["#/workspace?new", "/workspace?new"],
    ["#/redeem/PAYA-ABCD-EFGH", "/redeem#PAYA-ABCD-EFGH"],
    ["#/gift/PAYA-ABCD-EFGH/", "/gift#PAYA-ABCD-EFGH"],
    ["#/gift/PAYA-ABCD-EFGH?x=1", "/gift#PAYA-ABCD-EFGH"],
  ])("turns the old link %j into %j", (hash, href) => {
    expect(pathOfHashLink(hash)).toBe(href);
  });

  it("never moves unknown text out of the fragment: it may be a code", () => {
    expect(pathOfHashLink("#/PAYA-ABCD-EFGH")).toBe("/not-found");
    expect(pathOfHashLink("#/redeem?PAYA-ABCD-EFGH")).toBe("/redeem");
  });

  it.each(["", "#", "#main", "#PAYA-ABCD-EFGH"])("leaves %j alone", (hash) => {
    expect(pathOfHashLink(hash)).toBeUndefined();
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

export const NAV_ROUTES = [
  "chat",
  "images",
  "agent",
  "build",
  "workspaces",
  "wallet",
  "help",
] as const;
export type NavRouteId = (typeof NAV_ROUTES)[number];

// Reached by a link (a gift link, the wallet, credit mode, the landing page), never from the navigation.
export const ROUTES = [
  ...NAV_ROUTES,
  "gift",
  "redeem",
  "credit",
  "api",
  "workspace",
  "home",
] as const;
export type RouteId = (typeof ROUTES)[number];

export const DEFAULT_ROUTE: RouteId = "chat";

function isRouteId(value: string): value is RouteId {
  return (ROUTES as readonly string[]).includes(value);
}

export function parseRoute(hash: string): RouteId {
  const id = hash.replace(/^#\/?/, "").split(/[/?]/)[0] ?? "";
  if (id === "") return "home";
  return isRouteId(id) ? id : DEFAULT_ROUTE;
}

export function routeHref(id: RouteId): string {
  return id === "home" ? "#/" : `#/${id}`;
}

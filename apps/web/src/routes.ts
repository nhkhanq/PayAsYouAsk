export const NAV_ROUTES = ["chat", "images", "wallet", "help"] as const;
export type NavRouteId = (typeof NAV_ROUTES)[number];

// The gift screen is reached by a gift link or from the wallet, never from the navigation.
export const ROUTES = [...NAV_ROUTES, "gift"] as const;
export type RouteId = (typeof ROUTES)[number];

export const DEFAULT_ROUTE: RouteId = "chat";

function isRouteId(value: string): value is RouteId {
  return (ROUTES as readonly string[]).includes(value);
}

export function parseRoute(hash: string): RouteId {
  const id = hash.replace(/^#\/?/, "").split(/[/?]/)[0] ?? "";
  return isRouteId(id) ? id : DEFAULT_ROUTE;
}

export function routeHref(id: RouteId): string {
  return `#/${id}`;
}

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

export type PageId = RouteId | "notFound";

function isRouteId(value: string): value is RouteId {
  return (ROUTES as readonly string[]).includes(value);
}

// Also read by deploy/web-server.mjs, which answers 404 for "notFound".
export function parseRoute(pathname: string): PageId {
  const id = pathname.replace(/^\//, "").replace(/\/$/, "");
  if (id === "" || id === "index.html") return "home";
  return isRouteId(id) ? id : "notFound";
}

export function routeHref(id: RouteId): string {
  return id === "home" ? "/" : `/${id}`;
}

/**
 * The path of an old `#/` link, still on printed vouchers and shared gift links. Only a known screen name leaves the
 * fragment: anything else in it may be a code, and a path is sent to the server.
 */
export function pathOfHashLink(hash: string): string | undefined {
  if (!hash.startsWith("#/")) return undefined;
  const [path = "", query] = hash.slice(2).split("?");
  const [id = "", code = ""] = path.split("/");
  if (id === "") return "/";
  if (!isRouteId(id)) return "/not-found";
  if (id === "workspace" && query === "new") return `${routeHref(id)}?new`;
  return code === "" ? routeHref(id) : `${routeHref(id)}#${code}`;
}

import { parseRoute, pathOfHashLink } from "#src/shared/routes.ts";

export function subscribeToAddress(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener("hashchange", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener("hashchange", onChange);
  };
}

/** Moves inside the app without a page load, which would stop the wallet's node. */
export function navigate(href: string): void {
  const { pathname, search, hash } = window.location;
  if (href === `${pathname}${search}${hash}`) return;
  window.history.pushState(null, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

function appHref(event: MouseEvent): string | undefined {
  if (event.defaultPrevented || event.button !== 0) return undefined;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return undefined;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")) return undefined;
  if (link.target !== "" && link.target !== "_self") return undefined;
  const { origin, pathname, search, hash } = new URL(link.href);
  if (origin !== window.location.origin || parseRoute(pathname) === "notFound") return undefined;
  return `${pathname}${search}${hash}`;
}

export function listenForAppLinks(): () => void {
  const follow = (event: MouseEvent): void => {
    const href = appHref(event);
    if (href === undefined) return;
    event.preventDefault();
    navigate(href);
  };
  document.addEventListener("click", follow);
  return () => {
    document.removeEventListener("click", follow);
  };
}

export function followOldHashLinks(): void {
  const follow = (): void => {
    const href = pathOfHashLink(window.location.hash);
    if (href === undefined) return;
    window.history.replaceState(window.history.state, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
  };
  follow();
  subscribeToAddress(follow);
}

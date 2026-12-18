export function openAddress(href: string): void {
  window.history.replaceState(null, "", href);
}

export function addressBar(): string {
  const { pathname, search, hash } = window.location;
  return `${pathname}${search}${hash}`;
}

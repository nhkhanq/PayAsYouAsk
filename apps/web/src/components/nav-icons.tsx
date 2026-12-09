import type { JSX } from "react";
import type { NavRouteId } from "#src/routes.ts";

const PATHS: Readonly<Record<NavRouteId, string>> = {
  chat: "M4 5h16v11H9l-5 4Z",
  images: "M4 5h16v14H4ZM4 16l5-5 4 4 3-3 4 4",
  wallet: "M4 7h16v12H4ZM4 7l12-3v3M16 13h4",
  help: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 16.5v.5",
};

export function NavIcon({ route }: { readonly route: NavRouteId }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={PATHS[route]} />
    </svg>
  );
}

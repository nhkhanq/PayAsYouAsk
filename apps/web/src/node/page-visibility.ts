import type { VisibilitySource } from "@payasyouask/fiber";

// A hidden tab may pause the in-page node (fiber-js docs, Storage and Lifecycle).
export function createPageVisibility(doc: Document): VisibilitySource {
  return {
    isHidden: () => doc.visibilityState === "hidden",
    subscribe(listener) {
      doc.addEventListener("visibilitychange", listener);
      return () => {
        doc.removeEventListener("visibilitychange", listener);
      };
    },
  };
}

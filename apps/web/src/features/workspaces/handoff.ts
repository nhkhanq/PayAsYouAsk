// Kept for one read, by the screen it was handed to.
export type Handoff = {
  readonly route: "build" | "images" | "agent";
  readonly text: string;
  readonly aspectRatio?: string;
};

let pending: Handoff | undefined;

export function handOff(handoff: Handoff): void {
  pending = handoff;
}

export function takeHandoff(route: Handoff["route"]): Handoff | undefined {
  if (pending?.route !== route) return undefined;
  const taken = pending;
  pending = undefined;
  return taken;
}

export const hasHandoff = (route: Handoff["route"]): boolean => pending?.route === route;

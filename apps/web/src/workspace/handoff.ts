// A request a workspace agent hands to the screen that makes the thing: an app, a picture or a
// document. Kept for one read, by the screen it was handed to.
export type Handoff = {
  readonly route: "build" | "images" | "agent";
  readonly text: string;
  readonly aspectRatio?: string;
};

let pending: Handoff | undefined;

export function handOff(handoff: Handoff): void {
  pending = handoff;
}

/** The request handed to this screen, once; undefined when none waits. */
export function takeHandoff(route: Handoff["route"]): Handoff | undefined {
  if (pending?.route !== route) return undefined;
  const taken = pending;
  pending = undefined;
  return taken;
}

/** Whether a request waits for this screen, without taking it. */
export const hasHandoff = (route: Handoff["route"]): boolean => pending?.route === route;

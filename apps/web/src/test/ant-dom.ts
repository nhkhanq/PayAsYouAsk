const noop = (): undefined => undefined;

class NoResizeObserver {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
}

if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", { value: NoResizeObserver });
}

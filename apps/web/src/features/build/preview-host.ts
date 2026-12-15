// The preview runs a built app in a frame with no origin of its own (sandboxed, never
// allow-same-origin), served from a page of its own with a policy loose enough for apps to load
// packages from a CDN. Nothing in it can read this page's wallet or storage.
import { PREVIEW_MESSAGE_SOURCE } from "#src/features/build/bundle.ts";

export const PREVIEW_PAGE = "/preview.html";
export const PREVIEW_SANDBOX =
  "allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads";
export const PREVIEW_SHOW_TYPE = "payasyouask-preview:show";

export type PreviewMessage = {
  readonly kind: "ready" | "loaded" | "error";
  readonly message: string;
};

export type PreviewFrame = { readonly contentWindow: Window | null };

const KINDS = new Set(["ready", "loaded", "error"]);

export function readPreviewMessage(data: unknown): PreviewMessage | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { source, kind, message } = data as Record<string, unknown>;
  if (source !== PREVIEW_MESSAGE_SOURCE || typeof kind !== "string" || !KINDS.has(kind)) {
    return undefined;
  }
  return {
    kind: kind as PreviewMessage["kind"],
    message: typeof message === "string" ? message.slice(0, 2000) : "",
  };
}

/** Sends the page to the frame once it is ready, and passes on what the frame reports. */
export function attachPreview(
  host: EventTarget,
  frame: PreviewFrame,
  html: string,
  onMessage: (message: PreviewMessage) => void,
): () => void {
  const listener = (event: Event): void => {
    const { source, data } = event as MessageEvent<unknown>;
    // Only the frame's own window: any other window could post the same shape.
    if (frame.contentWindow === null || source !== frame.contentWindow) return;
    const read = readPreviewMessage(data);
    if (read === undefined) return;
    if (read.kind === "ready") {
      // The frame has no origin, so its origin cannot be named: "*" is the only target.
      frame.contentWindow.postMessage({ type: PREVIEW_SHOW_TYPE, html }, "*");
    }
    onMessage(read);
  };
  host.addEventListener("message", listener);
  return () => {
    host.removeEventListener("message", listener);
  };
}

export type CheckOptions = {
  readonly host: EventTarget;
  readonly createFrame: () => { readonly frame: PreviewFrame; readonly remove: () => void };
  readonly setTimer: (run: () => void, ms: number) => () => void;
  /** How long errors are still collected after the page loaded. */
  readonly settleMs: number;
  readonly timeoutMs: number;
};

/** Runs the page out of sight and gives what went wrong; empty when it ran clean. */
export function checkInPreview(html: string, options: CheckOptions): Promise<readonly string[]> {
  return new Promise((resolve) => {
    const errors: string[] = [];
    const { frame, remove } = options.createFrame();
    let cancelSettle: (() => void) | undefined;
    let isDone = false;
    const finish = (extra?: string): void => {
      if (isDone) return;
      isDone = true;
      detach();
      cancelTimeout();
      cancelSettle?.();
      remove();
      resolve(extra === undefined ? errors : [...errors, extra]);
    };
    const detach = attachPreview(options.host, frame, html, (message) => {
      if (message.kind === "error") errors.push(message.message);
      if (message.kind === "loaded" && cancelSettle === undefined) {
        cancelSettle = options.setTimer(() => {
          finish();
        }, options.settleMs);
      }
    });
    const cancelTimeout = options.setTimer(() => {
      finish(
        `The app did not finish loading within ${String(Math.round(options.timeoutMs / 1000))} seconds.`,
      );
    }, options.timeoutMs);
  });
}

/** The page's own check: a hidden frame of a phone's size, removed once read. */
export function checkInPagePreview(html: string): Promise<readonly string[]> {
  return checkInPreview(html, {
    host: window,
    createFrame: () => {
      const frame = document.createElement("iframe");
      frame.setAttribute("sandbox", PREVIEW_SANDBOX);
      frame.setAttribute("aria-hidden", "true");
      frame.tabIndex = -1;
      frame.style.cssText =
        "position:fixed;left:-10000px;top:0;width:390px;height:844px;border:0;visibility:hidden";
      frame.src = PREVIEW_PAGE;
      document.body.append(frame);
      return {
        frame,
        remove: () => {
          frame.remove();
        },
      };
    },
    setTimer: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => {
        clearTimeout(timer);
      };
    },
    settleMs: 2500,
    timeoutMs: 10_000,
  });
}

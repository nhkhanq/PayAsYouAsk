import { describe, expect, it } from "vitest";
import { PREVIEW_MESSAGE_SOURCE } from "#src/features/app-builder/bundle.ts";
import {
  attachPreview,
  checkInPreview,
  PREVIEW_SHOW_TYPE,
  readPreviewMessage,
  type PreviewFrame,
} from "#src/features/app-builder/preview-host.ts";

function fakeHost() {
  const target = new EventTarget();
  const posted: unknown[] = [];
  const frameWindow = {
    postMessage: (data: unknown) => {
      posted.push(data);
    },
  };
  const frame: PreviewFrame = { contentWindow: frameWindow as unknown as Window };
  const send = (data: unknown, source: unknown = frameWindow): void => {
    const event = new MessageEvent("message", { data });
    Object.defineProperty(event, "source", { value: source });
    target.dispatchEvent(event);
  };
  return { target, frame, posted, send };
}

const message = (kind: string, text = "") => ({
  source: PREVIEW_MESSAGE_SOURCE,
  kind,
  message: text,
});

describe("readPreviewMessage", () => {
  it("reads only the preview's own messages", () => {
    expect(readPreviewMessage(message("error", "boom"))).toEqual({
      kind: "error",
      message: "boom",
    });
    expect(readPreviewMessage({ source: "other", kind: "error", message: "x" })).toBeUndefined();
    expect(readPreviewMessage(message("unknown"))).toBeUndefined();
    expect(readPreviewMessage("text")).toBeUndefined();
  });
});

describe("attachPreview", () => {
  it("sends the page once the frame is ready, and passes on its messages", () => {
    const { target, frame, posted, send } = fakeHost();
    const seen: string[] = [];
    const detach = attachPreview(target, frame, "<p>app</p>", (read) => {
      seen.push(`${read.kind}:${read.message}`);
    });
    send(message("ready"));
    expect(posted).toEqual([{ type: PREVIEW_SHOW_TYPE, html: "<p>app</p>" }]);
    send(message("error", "boom"));
    // Another window's message is not the preview's.
    send(message("error", "spoofed"), {});
    detach();
    send(message("error", "after"));
    expect(seen).toEqual(["ready:", "error:boom"]);
  });
});

describe("checkInPreview", () => {
  function fakeTimers() {
    const pending: { atMs: number; run: () => void }[] = [];
    let nowMs = 0;
    return {
      setTimer: (run: () => void, ms: number) => {
        const entry = { atMs: nowMs + ms, run };
        pending.push(entry);
        return () => {
          pending.splice(pending.indexOf(entry), 1);
        };
      },
      advance: (ms: number) => {
        nowMs += ms;
        for (const entry of [...pending].sort((a, b) => a.atMs - b.atMs)) {
          if (entry.atMs <= nowMs && pending.includes(entry)) {
            pending.splice(pending.indexOf(entry), 1);
            entry.run();
          }
        }
      },
    };
  }

  it("gives the errors seen until a short while after the page loaded", async () => {
    const { target, frame, send } = fakeHost();
    const timers = fakeTimers();
    let isRemoved = false;
    const result = checkInPreview("<p>x</p>", {
      host: target,
      createFrame: () => ({
        frame,
        remove: () => {
          isRemoved = true;
        },
      }),
      setTimer: timers.setTimer,
      settleMs: 1000,
      timeoutMs: 8000,
    });
    send(message("ready"));
    send(message("error", "TypeError: a"));
    send(message("loaded"));
    send(message("error", "TypeError: b"));
    timers.advance(1000);
    expect(await result).toEqual(["TypeError: a", "TypeError: b"]);
    expect(isRemoved).toBe(true);
  });

  it("says so when the page never finished loading", async () => {
    const { target, frame, send } = fakeHost();
    const timers = fakeTimers();
    const result = checkInPreview("<p>x</p>", {
      host: target,
      createFrame: () => ({ frame, remove: () => undefined }),
      setTimer: timers.setTimer,
      settleMs: 1000,
      timeoutMs: 8000,
    });
    send(message("ready"));
    timers.advance(8000);
    expect(await result).toEqual(["The app did not finish loading within 8 seconds."]);
  });
});

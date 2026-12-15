import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSigningPopup, type PopupHost } from "#src/features/wallet/joyid-popup.ts";

const JOYID_ORIGIN = "https://testnet.joyid.dev";
const DEADLINE_MS = 240_000;
const SIGNED_TX = { version: "0x0", witnesses: ["0xab"] };

function fakeHost(options: { readonly isBlocked?: boolean } = {}) {
  const listeners = new Set<(event: MessageEvent) => void>();
  const popup = { closed: false, closes: 0, close: () => void (popup.closes += 1) };
  const host: PopupHost = {
    open: () => (options.isBlocked === true ? null : popup),
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  const post = (origin: string, data: unknown): void => {
    for (const listener of [...listeners]) listener({ origin, data } as MessageEvent);
  };
  return { host, popup, post, listeners };
}

function open(host: PopupHost) {
  return openSigningPopup({
    host,
    url: "https://x",
    joyidOrigin: JOYID_ORIGIN,
    deadlineMs: DEADLINE_MS,
  });
}

function started(session: ReturnType<typeof open>) {
  if ("refuse" in session) throw new Error("the popup was blocked");
  return session;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("openSigningPopup", () => {
  it("resolves with the signed data on a SignCkbRawTx message from the JoyID origin", async () => {
    const { host, popup, post, listeners } = fakeHost();
    const session = started(open(host));
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ signed: { tx: SIGNED_TX } });
    expect(popup.closes).toBe(1);
    expect(listeners.size).toBe(0);
  });

  it("ignores another origin and another message type", async () => {
    const { host, post } = fakeHost();
    const session = started(open(host));
    post("https://evil.example", { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    post(JOYID_ORIGIN, { type: "Auth", data: {} });
    post(JOYID_ORIGIN, "SignCkbRawTx");
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ signed: { tx: SIGNED_TX } });
  });

  it("gives cancelled for an error message from JoyID", async () => {
    const { host, post } = fakeHost();
    const session = started(open(host));
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", error: "User Rejected" });
    await expect(session.outcome).resolves.toEqual({ cancelled: "JOYID_CANCELLED" });
  });

  it("counts a reply with error null as signed", async () => {
    const { host, post } = fakeHost();
    const session = started(open(host));
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", error: null, data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ signed: { tx: SIGNED_TX } });
  });

  it("does not cancel when the popup only reports itself closed", async () => {
    const { host, popup, post } = fakeHost();
    const session = started(open(host));
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
    popup.closed = false;
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ signed: { tx: SIGNED_TX } });
  });

  it("gives JOYID_DEADLINE once the deadline passes, and ignores a later signature", async () => {
    const { host, popup, post } = fakeHost();
    const session = started(open(host));
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ cancelled: "JOYID_DEADLINE" });
    expect(popup.closes).toBe(1);
  });

  it("gives cancelled when cancel is called", async () => {
    const { host, post } = fakeHost();
    const session = started(open(host));
    session.cancel();
    post(JOYID_ORIGIN, { type: "SignCkbRawTx", data: { tx: SIGNED_TX } });
    await expect(session.outcome).resolves.toEqual({ cancelled: "JOYID_CANCELLED" });
  });

  it("refuses JOYID_POPUP_BLOCKED when the browser blocks the window", () => {
    const { host, listeners } = fakeHost({ isBlocked: true });
    expect(open(host)).toEqual({ refuse: "JOYID_POPUP_BLOCKED" });
    expect(listeners.size).toBe(0);
  });
});

// @vitest-environment jsdom
import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "#src/app/app.tsx";
import { formatGiftLink } from "#src/features/gift/gift-link.ts";
import { createGiftLinkStore } from "#src/features/gift/gift-link-store.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { pendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { GiftScreen } from "#src/features/gift/ui/gift-screen.tsx";

const RESELLER_URL = "https://reseller.example";
const APP_ORIGIN = "https://app.example";
const CODE = formatVoucherCode(Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => index * 3));
const GIFT_CODE = formatVoucherCode(
  Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => 200 - index),
);
// Forms a code can take in a request: as shown, without dashes, and without the prefix.
const CODE_FORMS = (code: string): readonly string[] => [
  code,
  code.replaceAll("-", ""),
  code.slice(5),
  code.slice(5).replaceAll("-", ""),
];

type Sent = { readonly url: string; readonly body: string };

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof URL) return value.href;
  if (value instanceof Request) return value.url;
  return "";
}

let container: HTMLDivElement;
let root: Root;
let sent: Sent[];

function mistype(code: string): string {
  return `${code.slice(0, -1)}${code.at(-1) === "0" ? "1" : "0"}`;
}

async function render(element: React.JSX.Element): Promise<void> {
  await act(() => {
    root.render(element);
    return Promise.resolve();
  });
}

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

// Every way a page can send a request, recorded, so a test can show the code was never in one.
function recordAllRequests(): void {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: asText(input), body: asText(init?.body) });
    return Promise.reject(new TypeError("no network in tests"));
  });
  vi.spyOn(XMLHttpRequest.prototype, "open").mockImplementation(function open(
    _method: string,
    url: string | URL,
  ) {
    sent.push({ url: asText(url), body: "" });
  });
  vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation((body) => {
    sent.push({ url: "", body: asText(body) });
  });
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data?: unknown) => {
      sent.push({ url, body: asText(data) });
      return true;
    },
  });
}

function expectNoRequestHolds(code: string): void {
  for (const request of sent) {
    for (const form of CODE_FORMS(code)) {
      expect(request.url.toUpperCase()).not.toContain(form);
    }
  }
}

function answering(status: number, body: unknown): FetchFn {
  return (url, init) => {
    sent.push({ url, body: asText(init.body) });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

function stateOf(): string | null | undefined {
  return container.querySelector("[data-state]")?.getAttribute("data-state");
}

async function submitCode(code: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>("input[name=code]");
  if (input === null) throw new Error("no code field");
  input.value = code;
  const button = container.querySelector<HTMLButtonElement>("button[type=submit]");
  await settle(() => {
    button?.click();
  });
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  sent = [];
  recordAllRequests();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => {
    root.unmount();
    return Promise.resolve();
  });
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pendingVoucher.take();
  window.location.hash = "";
  window.localStorage.clear();
});

describe("opening a gift link", () => {
  it("sends no request holding the code, and removes it from the address bar", async () => {
    window.location.hash = `#/gift/${GIFT_CODE}`;
    const historyLength = window.history.length;
    await render(<App />);
    expect(stateOf()).toBe("ready");
    // Only the format was checked here, so the page promises nothing the reseller has not.
    expect(container.textContent).toContain("It's checked when you redeem");
    expect(container.textContent).not.toContain("ready to redeem");
    expect(window.location.hash).toBe("#/gift");
    expect(window.location.href).not.toContain(GIFT_CODE.slice(5));
    expect(window.history.length).toBe(historyLength);
    expect(sent).toEqual([]);
    expectNoRequestHolds(GIFT_CODE);
  });

  it("links the received gift to the redeem screen", async () => {
    window.location.hash = `#/gift/${GIFT_CODE}`;
    await render(<App />);
    const link = container.querySelector<HTMLAnchorElement>("[data-state=ready] a");
    expect(link?.getAttribute("href")).toBe("#/redeem");
    expect(link?.textContent).toBe("Redeem now");
    pendingVoucher.take();
  });

  it("hands the code to redemption exactly once", async () => {
    window.location.hash = `#/gift/${GIFT_CODE.toLowerCase()}`;
    await render(<App />);
    expect(pendingVoucher.take()).toBe(GIFT_CODE);
    expect(pendingVoucher.take()).toBeUndefined();
  });

  it.each([
    ["a mistyped code", `#/gift/${mistype(GIFT_CODE)}`],
    ["junk", "#/gift/hello"],
  ])("shows a broken link for %s and hands nothing over", async (_case, hash) => {
    window.location.hash = hash;
    await render(<App />);
    expect(stateOf()).toBe("invalid");
    expect(window.location.hash).toBe("#/gift");
    expect(pendingVoucher.take()).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it("shows the giver's form, not a broken link, for a query after the gift route", async () => {
    window.location.hash = "#/gift?x=1";
    await render(<App />);
    expect(container.querySelector("input[name=code]")).not.toBeNull();
    expect(container.querySelector("[data-state=invalid]")).toBeNull();
    expect(window.location.hash).toBe("#/gift?x=1");
  });

  it("shows the giver's form for the gift route without a code", async () => {
    window.location.hash = "#/gift";
    await render(<App />);
    expect(container.querySelector("input[name=code]")).not.toBeNull();
    expect(pendingVoucher.take()).toBeUndefined();
  });
});

describe("a gift link opened while the gift screen is showing", () => {
  const SECOND_CODE = formatVoucherCode(
    Uint8Array.from({ length: VOUCHER_BYTES }, (_, index) => 50 + index),
  );

  async function openLink(code: string): Promise<void> {
    await act(() => {
      window.location.hash = `#/gift/${code}`;
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      return Promise.resolve();
    });
  }

  it("reads a link opened from the giver's form, strips it and hands it over", async () => {
    window.location.hash = "#/gift";
    await render(<App />);
    expect(container.querySelector("input[name=code]")).not.toBeNull();
    await openLink(GIFT_CODE);
    expect(stateOf()).toBe("ready");
    expect(window.location.hash).toBe("#/gift");
    expect(pendingVoucher.take()).toBe(GIFT_CODE);
    expect(sent).toEqual([]);
    expectNoRequestHolds(GIFT_CODE);
  });

  it("replaces a link already open with a second one", async () => {
    window.location.hash = `#/gift/${GIFT_CODE}`;
    await render(<App />);
    expect(stateOf()).toBe("ready");
    await openLink(SECOND_CODE);
    expect(stateOf()).toBe("ready");
    expect(window.location.hash).toBe("#/gift");
    expect(pendingVoucher.take()).toBe(SECOND_CODE);
    expect(pendingVoucher.take()).toBeUndefined();
    expect(sent).toEqual([]);
    expectNoRequestHolds(SECOND_CODE);
  });

  it("drops the open code when a broken link replaces it", async () => {
    window.location.hash = `#/gift/${GIFT_CODE}`;
    await render(<App />);
    await openLink(mistype(SECOND_CODE));
    expect(stateOf()).toBe("invalid");
    expect(window.location.hash).toBe("#/gift");
    expect(pendingVoucher.take()).toBeUndefined();
  });
});

describe("making a gift link", () => {
  // Without a resellerUrl prop the screen reads VITE_RESELLER_URL, which tests do not set.
  async function renderGiver(fetchFn: FetchFn, isConfigured = true) {
    window.location.hash = "#/gift";
    await render(
      <I18nProvider>
        <GiftScreen
          fetchFn={fetchFn}
          appOrigin={APP_ORIGIN}
          {...(isConfigured ? { resellerUrl: RESELLER_URL } : {})}
        />
      </I18nProvider>,
    );
  }

  it("sends the code in the body only and shows the link and its expiry", async () => {
    await renderGiver(answering(201, { giftCode: GIFT_CODE, expiresAtMs: Date.UTC(2026, 11, 17) }));
    await submitCode(CODE.toLowerCase());
    expect(stateOf()).toBe("made");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(`${RESELLER_URL}/v1/gifts`);
    expect(JSON.parse(sent[0]?.body ?? "")).toEqual({ code: CODE });
    expectNoRequestHolds(CODE);
    const link = container.querySelector<HTMLInputElement>("#gift-link");
    expect(link?.value).toBe(formatGiftLink(APP_ORIGIN, GIFT_CODE));
    expect(container.textContent).toContain("2026");
  });

  it("announces the copied link in a polite live region", async () => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: (text: string) => {
          copied.push(text);
          return Promise.resolve();
        },
      },
    });
    await renderGiver(answering(201, { giftCode: GIFT_CODE, expiresAtMs: 5 }));
    await submitCode(CODE);
    const region = container.querySelector("[data-copy-announcement]");
    expect(region?.getAttribute("aria-live")).toBe("polite");
    expect(region?.textContent).toBe("");
    const copyButton = container.querySelector<HTMLButtonElement>("button[type=button]");
    await settle(() => {
      copyButton?.click();
    });
    expect(copied).toEqual([formatGiftLink(APP_ORIGIN, GIFT_CODE)]);
    expect(region?.textContent).toBe("Gift link copied.");
  });

  it("keeps the code and the link out of page translation", async () => {
    await renderGiver(answering(201, { giftCode: GIFT_CODE, expiresAtMs: 5 }));
    expect(container.querySelector("input[name=code]")?.getAttribute("translate")).toBe("no");
    await submitCode(CODE);
    expect(container.querySelector("#gift-link")?.getAttribute("translate")).toBe("no");
  });

  it.each([
    [409, "VOUCHER_USED"],
    [409, "GIFT_NOT_REGIFTABLE"],
    [404, "VOUCHER_UNKNOWN"],
  ])("shows the %i refusal %s as its own state", async (status, code) => {
    await renderGiver(answering(status, { error: code, message: "words" }));
    await submitCode(CODE);
    expect(stateOf()).toBe("refused");
    expect(container.querySelector("[data-code]")?.getAttribute("data-code")).toBe(code);
  });

  it("refuses a mistyped code on the page, sending nothing", async () => {
    await renderGiver(answering(201, {}));
    await submitCode(mistype(CODE));
    expect(container.querySelector("[data-code]")?.getAttribute("data-code")).toBe(
      "VOUCHER_CHECKSUM_INVALID",
    );
    expect(sent).toEqual([]);
  });

  it.each([
    ["a 503", answering(503, { error: "TRANSFER_UNAVAILABLE" })],
    ["a network error", () => Promise.reject(new TypeError("offline"))],
  ])("shows the unavailable state for %s", async (_case, fetchFn) => {
    await renderGiver(fetchFn);
    await submitCode(CODE);
    expect(stateOf()).toBe("unavailable");
  });

  it("keeps the link made on this device and lists it as waiting", async () => {
    const expiresAtMs = Date.UTC(2026, 11, 22);
    await renderGiver(answering(201, { giftCode: GIFT_CODE, expiresAtMs }));
    await submitCode(CODE);
    const saved = createGiftLinkStore(() => window.localStorage).load();
    expect(saved).toMatchObject([
      { giftCode: GIFT_CODE, voucherEnding: CODE.slice(-4), expiresAtMs },
    ]);
    const item = container.querySelector("[data-gift-state]");
    expect(item?.getAttribute("data-gift-state")).toBe("waiting");
    expect(item?.querySelector("input")?.value).toBe(formatGiftLink(APP_ORIGIN, GIFT_CODE));
    expect(window.localStorage.getItem("payasyouask-gift-links") ?? "").not.toContain(CODE);
  });

  it("checks the saved links' states once on opening, in the body only", async () => {
    createGiftLinkStore(() => window.localStorage).add({
      giftCode: GIFT_CODE,
      voucherEnding: "F112",
      madeAtMs: 1,
      expiresAtMs: 2,
    });
    await renderGiver(answering(200, { gifts: [{ state: "used", expiresAtMs: 2 }] }));
    await settle(() => undefined);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(`${RESELLER_URL}/v1/gifts/status`);
    expect(JSON.parse(sent[0]?.body ?? "")).toEqual({ codes: [GIFT_CODE] });
    expectNoRequestHolds(GIFT_CODE);
    expect(container.querySelector("[data-gift-state]")?.getAttribute("data-gift-state")).toBe(
      "used",
    );
  });

  it("forgets a saved link from this device", async () => {
    createGiftLinkStore(() => window.localStorage).add({
      giftCode: GIFT_CODE,
      voucherEnding: "F112",
      madeAtMs: 1,
      expiresAtMs: 2,
    });
    await renderGiver(answering(200, { gifts: [{ state: "expired", expiresAtMs: 2 }] }));
    const forget = container.querySelector<HTMLButtonElement>("[data-forget-gift]");
    await settle(() => {
      forget?.click();
    });
    expect(container.querySelector("[data-gift-state]")).toBeNull();
    expect(createGiftLinkStore(() => window.localStorage).load()).toEqual([]);
  });

  it("says until when the voucher's live link lasts when it already has one", async () => {
    await renderGiver(
      answering(409, { error: "GIFT_ALREADY_MADE", expiresAtMs: Date.UTC(2026, 11, 22) }),
    );
    await submitCode(CODE);
    const refusal = container.querySelector("[data-code]");
    expect(refusal?.getAttribute("data-code")).toBe("GIFT_ALREADY_MADE");
    expect(refusal?.textContent).toContain("2026");
  });

  it("says the app has no reseller, sending nothing, when none is configured", async () => {
    await renderGiver(answering(201, {}), false);
    await submitCode(CODE);
    expect(stateOf()).toBe("not-configured");
    expect(sent).toEqual([]);
  });
});

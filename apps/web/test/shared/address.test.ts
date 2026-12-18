// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  followOldHashLinks,
  listenForAppLinks,
  navigate,
  subscribeToAddress,
} from "#src/shared/address.ts";
import { addressBar, openAddress } from "#test/support/address.ts";

let stop: () => void;

function click(html: string, init: MouseEventInit = {}): MouseEvent {
  document.body.innerHTML = html;
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  document.body.querySelector("[data-hit]")?.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  openAddress("/chat");
  stop = listenForAppLinks();
});

afterEach(() => {
  stop();
  document.body.innerHTML = "";
  openAddress("/");
});

describe("links inside the app", () => {
  it("moves to another screen without a page load, also from inside the link", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeToAddress(onChange);
    const event = click('<a href="/workspace?new"><span data-hit=""></span></a>');
    unsubscribe();
    expect(event.defaultPrevented).toBe(true);
    expect(addressBar()).toBe("/workspace?new");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another site", '<a data-hit="" href="https://example.com/chat"></a>', {}],
    ["a path that is no screen", '<a data-hit="" href="/reseller/dashboard"></a>', {}],
    ["a new tab", '<a data-hit="" target="_blank" href="/wallet"></a>', {}],
    ["a download", '<a data-hit="" download="" href="/wallet"></a>', {}],
    ["a click with Ctrl", '<a data-hit="" href="/wallet"></a>', { ctrlKey: true }],
    ["a middle click", '<a data-hit="" href="/wallet"></a>', { button: 1 }],
  ])("leaves %s to the browser", (_case, html, init) => {
    // jsdom cannot load pages: the last listener only stops its "not implemented" notice.
    const notice = vi.fn((event: Event) => {
      expect(event.defaultPrevented).toBe(false);
      event.preventDefault();
    });
    window.addEventListener("click", notice, { once: true });
    click(html, init);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(addressBar()).toBe("/chat");
  });

  it("adds no history entry for the screen already open", () => {
    const { length } = window.history;
    navigate("/chat");
    expect(window.history.length).toBe(length);
  });
});

describe("old hash links", () => {
  it("opens the new address in place, keeping a voucher code in the fragment", () => {
    openAddress("/#/redeem/PAYA-ABCD-EFGH");
    const { length } = window.history;
    followOldHashLinks();
    expect(addressBar()).toBe("/redeem#PAYA-ABCD-EFGH");
    expect(window.history.length).toBe(length);
    openAddress("/wallet#/help");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(addressBar()).toBe("/help");
  });
});

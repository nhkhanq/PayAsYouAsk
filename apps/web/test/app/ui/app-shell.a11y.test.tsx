// @vitest-environment jsdom
import { formatVoucherCode, VOUCHER_BYTES } from "@payasyouask/core";
import axe from "axe-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "#src/app/app.tsx";
import { LanguageSwitch } from "#src/app/ui/language-switch.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { en } from "#src/shared/i18n/messages/en.ts";
import { pendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import { navigate } from "#src/shared/address.ts";
import { ROUTES, routeHref } from "#src/shared/routes.ts";
import { addressBar, openAddress } from "#test/support/address.ts";
import "#test/support/ant-dom.ts";

const fiberJs = vi.hoisted(() => ({ isImported: false }));
vi.mock("#src/shared/node/fiber-js-instance.ts", () => {
  fiberJs.isImported = true;
  return {};
});

const SERIOUS = new Set(["serious", "critical"]);
const SECOND_LOCALE = { ...en, "language.name": "Second" };

let container: HTMLDivElement;
let root: Root;

async function render(element: React.JSX.Element): Promise<void> {
  await act(() => {
    root.render(element);
    return Promise.resolve();
  });
}

async function seriousViolations(): Promise<readonly string[]> {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return results.violations
    .filter((violation) => SERIOUS.has(violation.impact ?? ""))
    .map((violation) => violation.id);
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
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
  openAddress("/");
});

describe("app shell", () => {
  it("closes the sidebar and opens it again, and keeps the choice on this device", async () => {
    openAddress("/wallet");
    await render(<App />);
    const shell = container.querySelector(".ant-layout");
    expect(shell?.hasAttribute("data-collapsed")).toBe(false);
    await act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="collapse-sidebar"]')?.click();
      return Promise.resolve();
    });
    expect(shell?.hasAttribute("data-collapsed")).toBe(true);
    expect(localStorage.getItem("payasyouask.sidebarCollapsed")).toBe("1");
    await act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="expand-sidebar"]')?.click();
      return Promise.resolve();
    });
    expect(shell?.hasAttribute("data-collapsed")).toBe(false);
    expect(container.querySelector('[data-action="expand-sidebar"]')).toBeNull();
  });

  it("lists Chat, Images, Agent, Build, Wallet and Help in order and marks the current one", async () => {
    openAddress("/wallet");
    await render(<App />);
    const links = [...container.querySelectorAll("nav a")];
    expect(links.map((link) => link.textContent)).toEqual([
      "Chat",
      "Images",
      "Agent",
      "Build",
      "Wallet",
      "Help",
    ]);
    expect(links.map((link) => link.getAttribute("aria-current"))).toEqual([
      null,
      null,
      null,
      null,
      "page",
      null,
    ]);
  });

  it("has one main landmark, one h1 and the skip link first", async () => {
    openAddress("/chat");
    await render(<App />);
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    const first = container.querySelector("a, button, select");
    expect(first?.getAttribute("href")).toBe("#main");
  });

  it("keeps the route and hash and focuses main when the skip link is used", async () => {
    openAddress("/wallet");
    await render(<App />);
    const skipLink = container.querySelector<HTMLAnchorElement>("a[href='#main']");
    await act(() => {
      skipLink?.click();
      return Promise.resolve();
    });
    expect(addressBar()).toBe("/wallet");
    expect(container.querySelector("h1")?.textContent).toBe("Wallet");
    expect(document.activeElement).toBe(container.querySelector("main"));
  });

  it("does not move focus on first load, so the skip link stays the first Tab stop", async () => {
    openAddress("/help");
    await render(<App />);
    expect(document.activeElement).toBe(document.body);
  });

  it("moves focus to the heading after a route change", async () => {
    openAddress("/chat");
    await render(<App />);
    await act(() => {
      navigate("/help");
      return Promise.resolve();
    });
    expect(document.activeElement?.tagName).toBe("H1");
    expect(document.activeElement?.textContent).toBe("Help");
  });

  it("sets the document title from the catalogue", async () => {
    openAddress("/help");
    await render(<App />);
    expect(document.title).toBe("Help - PayAsYouAsk");
  });

  it("shows the preview notice that it runs on testnet and takes no real funds", async () => {
    openAddress("/chat");
    await render(<App />);
    expect(container.querySelector("[role=note]")?.textContent).toBe(
      "Testnet preview: never use real funds.",
    );
  });
});

describe("page not found", () => {
  it("says so for an unknown path, with ways back, and starts no wallet", async () => {
    openAddress("/nope");
    await render(<App />);
    expect(container.querySelector("h1")?.textContent).toBe("Page not found");
    expect(document.title).toBe("Page not found - PayAsYouAsk");
    expect(container.querySelector("[data-node-light]")).toBeNull();
    const links = [...container.querySelectorAll("main a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/chat", "/"]);
    expect(await seriousViolations()).toEqual([]);
  });

  it("opens the chat from there without loading the page again", async () => {
    openAddress("/nope");
    await render(<App />);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(() => {
      container.querySelector("main a")?.dispatchEvent(click);
      return Promise.resolve();
    });
    expect(click.defaultPrevented).toBe(true);
    expect(addressBar()).toBe("/chat");
    expect(container.querySelector("h1")?.textContent).toBe("Chat");
  });
});

describe("landing page", () => {
  it("opens on the bare address, with one h1 and a way into the chat", async () => {
    await render(<App />);
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1")?.textContent).toBe("Pay only forwhat you ask.");
    const starts = [...container.querySelectorAll("a")].filter(
      (link) => link.textContent === "Get started",
    );
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.every((link) => link.getAttribute("href") === "/chat")).toBe(true);
  });

  it("says it is a testnet preview, not offered where crypto payments are unlawful", async () => {
    await render(<App />);
    expect(container.textContent).toContain(
      "Testnet preview: never use real funds. Not offered where paying with crypto is unlawful.",
    );
    expect(container.textContent).not.toMatch(/trustless/i);
  });
});

describe("browser without page isolation", () => {
  it("explains credit mode instead of failing, and never loads fiber-js", async () => {
    expect(globalThis.crossOriginIsolated).not.toBe(true);
    openAddress("/chat");
    await render(<App />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const light = container.querySelector("[role=status][data-node-light]");
    expect(light?.getAttribute("data-node-light")).toBe("on");
    expect(light?.textContent).toBe("Wallet: Prepaid credit");
    expect(container.querySelector("[data-node-state=ready]")).toBeNull();
    const status = container.querySelector("[role=status][data-node-state]");
    expect(status?.textContent).toContain(en["node.credit.title"]);
    expect(status?.textContent).toContain(en["node.credit.howTo"]);
    expect(fiberJs.isImported).toBe(false);
  });
});

describe("language switch", () => {
  it("renders nothing with one locale", async () => {
    await render(
      <I18nProvider>
        <LanguageSwitch locales={["en"]} names={{ en: "English" }} />
      </I18nProvider>,
    );
    expect(container.innerHTML).toBe("");
  });

  it("offers two locales and sets the document language on change", async () => {
    await render(
      <I18nProvider catalogues={{ en, fr: SECOND_LOCALE }}>
        <LanguageSwitch locales={["en", "fr"]} names={{ en: "English", fr: "Second" }} />
      </I18nProvider>,
    );
    const trigger = container.querySelector<HTMLButtonElement>("button[aria-haspopup=listbox]");
    const labelId = trigger?.getAttribute("aria-labelledby")?.split(" ")[0] ?? "";
    expect(document.getElementById(labelId)?.textContent).toContain("Language");
    const options = [...container.querySelectorAll<HTMLElement>("[role=option]")];
    expect(options.map((option) => option.textContent)).toEqual(["English", "Second"]);
    await act(() => {
      trigger?.click();
      return Promise.resolve();
    });
    await act(() => {
      options[1]?.click();
      return Promise.resolve();
    });
    expect(document.documentElement.lang).toBe("fr");
  });
});

describe("accessibility (axe, serious and critical)", () => {
  it.each(ROUTES)("finds none on the %s screen", async (route) => {
    openAddress(routeHref(route));
    await render(<App />);
    expect(await seriousViolations()).toEqual([]);
  });

  it.each([
    ["an opened gift link", `/gift#${formatVoucherCode(new Uint8Array(VOUCHER_BYTES))}`],
    ["a broken gift link", "/gift#hello"],
  ])("finds none on %s", async (_case, address) => {
    openAddress(address);
    await render(<App />);
    expect(container.querySelector("[data-state]")).not.toBeNull();
    expect(await seriousViolations()).toEqual([]);
    pendingVoucher.take();
  });

  it("finds none with a second language and the switch shown", async () => {
    await render(
      <I18nProvider catalogues={{ en, fr: SECOND_LOCALE }} initialLocale="fr">
        <LanguageSwitch locales={["en", "fr"]} names={{ en: "English", fr: "Second" }} />
      </I18nProvider>,
    );
    expect(await seriousViolations()).toEqual([]);
  });

  it("reports an unlabelled button, so the check can fail", async () => {
    await render(<button type="button" />);
    expect(await seriousViolations()).toContain("button-name");
  });
});

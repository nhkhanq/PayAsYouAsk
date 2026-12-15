// @vitest-environment jsdom
import axe from "axe-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NodeStatus } from "#src/app/ui/node-status.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { en } from "#src/shared/i18n/messages/en.ts";
import type { NodeStatus as Status } from "#src/shared/node/node-runtime.ts";

const SERIOUS = new Set(["serious", "critical"]);
const NODE_ID = `03${"8a".repeat(32)}`;

let container: HTMLDivElement;
let root: Root;

async function show(status: Status): Promise<void> {
  await act(() => {
    root.render(
      <I18nProvider>
        <NodeStatus status={status} />
      </I18nProvider>,
    );
    return Promise.resolve();
  });
}

const region = (): HTMLElement | null => container.querySelector("[role=status]");
const iconKind = (): string | null | undefined =>
  container.querySelector("svg")?.getAttribute("data-icon");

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
});

describe("node status", () => {
  it("shows each phase in its own words and with its own icon, in a status region", async () => {
    const seen = new Map<string, string | null | undefined>();
    for (const phase of ["starting", "connecting", "ready", "paused"] as const) {
      await show({ phase, channels: [] });
      expect(region()?.textContent).toBe(en[`node.phase.${phase}`]);
      seen.set(phase, iconKind());
    }
    expect(new Set(seen.values()).size).toBe(4);
  });

  it("keeps the node id out of the status pill", async () => {
    await show({ phase: "ready", channels: [], nodeId: NODE_ID });
    expect(region()?.textContent).toContain(en["node.phase.ready"]);
    expect(region()?.textContent).not.toContain(NODE_ID.slice(0, 10));
  });

  it("explains credit mode on an unsupported browser, without error wording", async () => {
    await show({ unsupported: "PAGE_NOT_ISOLATED" });
    const text = region()?.textContent ?? "";
    expect(text).toContain(en["node.credit.title"]);
    expect(text).toContain("capped at one large voucher");
    expect(text).toContain(en["credit.learnMore"]);
    expect(container.querySelector("a")?.getAttribute("href")).toBe("#/credit");
    expect(text).not.toMatch(/fail|error|could not/i);
    expect(iconKind()).toBe("credit");
  });

  it("shows the storage-lost message when the node's data is gone", async () => {
    await show({ stopped: "NODE_STORAGE_LOST", missingChannelIds: [`0x${"11".repeat(32)}`] });
    expect(region()?.textContent).toBe(en["node.storageLost"]);
    expect(iconKind()).toBe("stopped");
  });

  it("names the app when it is open in another tab, and offers to use it here", async () => {
    await show({ stopped: "NODE_IN_OTHER_TAB" });
    expect(region()?.querySelector("p")?.textContent).toBe(
      "PayAsYouAsk is open in another window or tab.",
    );
    expect(region()?.querySelector("button")?.textContent).toBe(en["node.useHere"]);
  });

  it.each([
    [{ phase: "starting", channels: [] }],
    [{ phase: "ready", channels: [], nodeId: NODE_ID }],
    [{ unsupported: "PAGE_NOT_ISOLATED" }],
    [{ stopped: "NODE_START_TIMEOUT" }],
  ] as const)("has no serious axe violation for %j", async (status) => {
    await show(status);
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    const serious = results.violations.filter((v) => SERIOUS.has(v.impact ?? ""));
    expect(serious.map((v) => v.id)).toEqual([]);
  });
});

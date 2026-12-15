// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { SyncSection } from "#src/features/sync/ui/sync-section.tsx";
import { type SyncControls } from "#src/features/sync/sync-controls.ts";
import type { SyncStatus } from "#src/features/sync/sync-engine.ts";
import "#test/support/ant-dom.ts";

let container: HTMLDivElement;
let root: Root;

function fakeControls(initial: SyncStatus): SyncControls & { offCalls: boolean[]; syncs: number } {
  let status = initial;
  const listeners = new Set<() => void>();
  const controls = {
    offCalls: [] as boolean[],
    syncs: 0,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getStatus: () => status,
    setOff: (isOff: boolean) => {
      controls.offCalls.push(isOff);
      status = isOff ? { state: "off" } : { state: "syncing" };
      for (const listener of listeners) listener();
    },
    syncNow: () => {
      controls.syncs += 1;
    },
  };
  return controls;
}

function render(controls: SyncControls): void {
  act(() => {
    root.render(
      <I18nProvider>
        <SyncSection controls={controls} />
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("SyncSection", () => {
  it("shows when this device last synced and syncs again on request", () => {
    const controls = fakeControls({ state: "synced", atMs: 0, isCut: false });
    render(controls);
    expect(container.querySelector("[data-sync-state]")?.getAttribute("data-sync-state")).toBe(
      "synced",
    );
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="sync-now"]')?.click();
    });
    expect(controls.syncs).toBe(1);
  });

  it("turns sync off and on for this device", () => {
    const controls = fakeControls({ state: "synced", atMs: 0, isCut: false });
    render(controls);
    const toggle = (): void => {
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-action="sync-toggle"]')?.click();
      });
    };
    toggle();
    expect(controls.offCalls).toEqual([true]);
    expect(container.querySelector('[data-action="sync-now"]')).toBeNull();
    expect(container.textContent).toContain("Sync is off on this device.");
    toggle();
    expect(controls.offCalls).toEqual([true, false]);
  });

  it("says when the synced copy cannot be opened with this device's keys", () => {
    render(fakeControls({ state: "error", code: "SYNC_UNREADABLE" }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("can't be opened");
  });
});

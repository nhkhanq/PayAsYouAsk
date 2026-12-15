// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Spending, SpendingStore } from "#src/shared/spending/spending-store.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { SpendingLimitsSection } from "#src/features/wallet/ui/spending-limits.tsx";
import "#test/support/ant-dom.ts";

let container: HTMLDivElement;
let root: Root;
let spending: Spending;

const memorySpending: SpendingStore = {
  load: () => spending,
  saveLimits: (limits) => {
    spending = { ...spending, limits };
    return true;
  },
  recordSpend: () => true,
  forgetSpend: () => true,
};

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  spending = { limits: { perModelShannons: new Map() }, spends: [] };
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

describe("SpendingLimitsSection", () => {
  it("saves the daily and per-model limits typed in CKB, and refuses other text", async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <SpendingLimitsSection
            store={memorySpending}
            models={["fast-chat"]}
            nowMs={() => 1_800_000_000_000}
            spendsKey=""
          />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    const field = (name: string): HTMLInputElement => {
      const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (input === null) throw new Error(`no ${name} field`);
      return input;
    };
    field("daily").value = "2.5";
    field("model:fast-chat").value = "1";
    await act(async () => {
      field("daily").form?.requestSubmit();
      await Promise.resolve();
    });
    expect(spending.limits).toEqual({
      dailyShannons: 250_000_000n,
      perModelShannons: new Map([["fast-chat", 100_000_000n]]),
    });
    expect(container.querySelector('[data-state="limits-saved"]')).not.toBeNull();
    field("daily").value = "lots";
    await act(async () => {
      field("daily").form?.requestSubmit();
      await Promise.resolve();
    });
    expect(container.querySelector('[data-state="limits-invalid"]')?.getAttribute("role")).toBe(
      "alert",
    );
    expect(spending.limits.dailyShannons).toBe(250_000_000n);
  });
});

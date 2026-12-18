// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Select } from "#src/shared/ui/select.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";

let container: HTMLDivElement;
let root: Root;

const MODELS = [
  "claude-haiku-5.5",
  "deepseek-v4.1-flash",
  "gpt-5.6-luna",
  "llama-4-maverick",
  "gemini-3.8-flash",
  "glm-5.4",
  "kimi-k3",
  "claude-sonnet-5.5",
  "gpt-5.5",
];

async function show(names: readonly string[], onChange: (value: string) => void): Promise<void> {
  await act(() => {
    root.render(
      <I18nProvider>
        <Select
          label="Model"
          value={names[0] ?? ""}
          options={names.map((name) => ({ value: name, label: name }))}
          onChange={onChange}
        />
      </I18nProvider>,
    );
    return Promise.resolve();
  });
}

async function openList(): Promise<void> {
  await act(() => {
    container.querySelector("button")?.click();
    return Promise.resolve();
  });
}

// React reads the value through the prototype's setter, so it is set there rather than on the input.
function setNativeValue(input: HTMLInputElement, text: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.apply(input, [text]);
}

async function type(input: HTMLInputElement, text: string): Promise<void> {
  await act(() => {
    setNativeValue(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return Promise.resolve();
  });
}

const optionLabels = (): string[] =>
  [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent);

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

describe("Select", () => {
  it("has no search field for a short list", async () => {
    await show(MODELS.slice(0, 3), vi.fn());
    await openList();
    expect(container.querySelector('input[type="search"]')).toBeNull();
  });

  it("filters a long list as the user types, and Enter picks the first match", async () => {
    const onChange = vi.fn();
    await show(MODELS, onChange);
    await openList();
    const search = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (search === null) throw new Error("expected a search field");
    expect(document.activeElement).toBe(search);
    await type(search, "GPT");
    expect(optionLabels()).toEqual(["gpt-5.6-luna", "gpt-5.5"]);
    await act(() => {
      search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      return Promise.resolve();
    });
    expect(onChange).toHaveBeenCalledWith("gpt-5.6-luna");
  });

  it("says so when nothing matches", async () => {
    await show(MODELS, vi.fn());
    await openList();
    const search = container.querySelector<HTMLInputElement>('input[type="search"]');
    if (search === null) throw new Error("expected a search field");
    await type(search, "nothing");
    expect(optionLabels()).toEqual([]);
    expect(container.textContent).toContain("No match");
  });
});

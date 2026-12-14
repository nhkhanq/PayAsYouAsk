// @vitest-environment jsdom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OpenWorkspace } from "#src/components/workspace-switcher.tsx";
import { I18nProvider } from "#src/i18n/i18n-context.tsx";
import { WorkspacesScreen } from "#src/screens/workspaces-screen.tsx";
import "#src/test/ant-dom.ts";
import { getPageWorkspaces } from "#src/workspace/page-workspaces.ts";
import { PERSONAL_ID, type Workspace } from "#src/workspace/workspace.ts";

const SHOP: Workspace = {
  id: "ws-shop",
  name: "Shop",
  icon: "🛍️",
  domain: "Online selling",
  instructions: "",
  notes: "",
  agents: [{ id: "a1", name: "Listing Writer", role: "Write listings." }],
  starters: [],
  createdAtMs: 1,
  updatedAtMs: 1,
};

let container: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode): void {
  act(() => {
    root.render(
      <I18nProvider>
        <AntApp>{node}</AntApp>
      </I18nProvider>,
    );
  });
}

beforeEach(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  window.location.hash = "#/workspaces";
  await getPageWorkspaces().save(SHOP);
});

afterEach(async () => {
  act(() => {
    root.unmount();
  });
  container.remove();
  getPageWorkspaces().open(PERSONAL_ID);
  await getPageWorkspaces().remove(SHOP.id);
});

describe("workspaces screen", () => {
  it("lists the workspaces without the general space, and opens one into its chat", () => {
    render(<WorkspacesScreen />);
    const cards = [...container.querySelectorAll<HTMLButtonElement>("[data-workspace]")];
    expect(cards.map((card) => card.dataset.workspace)).toEqual([SHOP.id]);
    expect(container.querySelector('[data-action="workspace-new"]')).not.toBeNull();

    act(() => {
      cards[0]?.click();
    });

    expect(getPageWorkspaces().opened().id).toBe(SHOP.id);
    expect(window.location.hash).toBe("#/chat");
  });
});

describe("open workspace in the menu", () => {
  it("shows nothing in the general space", () => {
    render(<OpenWorkspace isCurrent={false} />);
    expect(container.querySelector("[data-open-workspace]")).toBeNull();
  });

  it("names the open workspace and leaves it for the general space", () => {
    getPageWorkspaces().open(SHOP.id);
    render(<OpenWorkspace isCurrent />);
    expect(container.querySelector("[data-open-workspace]")?.textContent).toContain("Shop");

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-action="workspace-leave"]')?.click();
    });

    expect(getPageWorkspaces().opened().id).toBe(PERSONAL_ID);
    expect(container.querySelector("[data-open-workspace]")).toBeNull();
  });
});

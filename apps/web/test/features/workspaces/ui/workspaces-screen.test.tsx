// @vitest-environment jsdom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { OpenWorkspace } from "#src/features/workspaces/ui/workspace-switcher.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { WorkspacesScreen } from "#src/features/workspaces/ui/workspaces-screen.tsx";
import { addressBar, openAddress } from "#test/support/address.ts";
import "#test/support/ant-dom.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { PERSONAL_ID, type Workspace } from "#src/features/workspaces/workspace.ts";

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
  openAddress("/workspaces");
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
    expect(addressBar()).toBe("/chat");
  });

  it("asks before deleting a workspace, and keeps it when the user cancels", async () => {
    render(<WorkspacesScreen />);
    const remove = (): void => {
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-action="workspace-delete"]')?.click();
      });
    };
    remove();
    const dialog = document.querySelector(".ant-modal");
    expect(dialog?.textContent).toContain("Shop");
    act(() => {
      [...document.querySelectorAll<HTMLButtonElement>(".ant-modal button")]
        .find((button) => button.textContent === "Keep it")
        ?.click();
    });
    expect(
      getPageWorkspaces()
        .list()
        .some((listed) => listed.id === SHOP.id),
    ).toBe(true);

    remove();
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-action="confirm-delete"]')?.click();
      await Promise.resolve();
    });
    expect(
      getPageWorkspaces()
        .list()
        .some((listed) => listed.id === SHOP.id),
    ).toBe(false);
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

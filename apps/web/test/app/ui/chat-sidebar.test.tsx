// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatHistory } from "#src/features/chat/chat-history.ts";
import type { ChatSession, ChatState } from "#src/features/chat/chat-session.ts";
import { ChatSidebar } from "#src/app/ui/chat-sidebar.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import "#test/support/ant-dom.ts";

let container: HTMLDivElement;
let root: Root;

const STATE: ChatState = {
  chatId: "current",
  quote: { kind: "loading" },
  messages: [],
  hasPending: false,
};

const CHATS = [{ id: "old", title: "Trip plan", updatedAtMs: 0, messageCount: 2 }];

function fakes() {
  const removed: string[] = [];
  const session = {
    getState: () => STATE,
    subscribe: () => () => undefined,
  } as unknown as ChatSession;
  const history: ChatHistory = {
    list: () => CHATS,
    load: () => [],
    save: () => undefined,
    remove: (id) => {
      removed.push(id);
    },
    subscribe: () => () => undefined,
  };
  return { session, history, removed };
}

const confirmButton = (): HTMLButtonElement | null =>
  document.body.querySelector<HTMLButtonElement>('[data-action="confirm-delete"]');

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

describe("ChatSidebar", () => {
  it("asks before deleting a chat, and deletes it only once confirmed", async () => {
    const { session, history, removed } = fakes();
    await act(async () => {
      root.render(
        <I18nProvider>
          <ChatSidebar session={session} history={history} />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label^="Delete"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(removed).toEqual([]);
    expect(document.body.textContent).toContain('Delete "Trip plan"?');
    await act(async () => {
      confirmButton()?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(removed).toEqual(["old"]);
  });
});

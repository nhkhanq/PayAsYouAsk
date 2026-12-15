// @vitest-environment jsdom
import { formatCkb, PROMPT_MAX_BYTES } from "@payasyouask/core";
import axe from "axe-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatHistory } from "#src/features/chat/chat-history.ts";
import type { ChatMessage, ChatSession, ChatState } from "#src/features/chat/chat-session.ts";
import type { ChatQuote } from "#src/shared/api/service-client.ts";
import type { Spending, SpendingStore } from "#src/shared/spending/spending-store.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { ChatScreen } from "#src/features/chat/ui/chat-screen.tsx";
import "#test/support/ant-dom.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import type { ToolRunner } from "#src/features/tools/tool-run.ts";
import { PERSONAL, PERSONAL_ID, type Workspace } from "#src/features/workspaces/workspace.ts";

const HASH = `0x${"12".repeat(32)}`;
const QUOTE: ChatQuote = {
  model: "fast-chat",
  kind: "chat",
  priceUsdMicros: 1_200n,
  priceShannons: 1_500_000_000n,
  feeShannons: 30_000_000n,
  validUntilMs: 1_800_000_060_000,
};
const READY: ChatState = {
  chatId: "chat-1",
  quote: { kind: "ready", isSimulated: true, quotes: [QUOTE], model: "fast-chat", quote: QUOTE },
  messages: [],
  balanceShannons: 100_000_000_000n,
  hasPending: false,
};
const MESSAGE: ChatMessage = {
  id: "message-1",
  model: "fast-chat",
  prompt: "Hello",
  status: "done",
  answer: "Hi there",
  isSimulated: true,
  receipt: {
    priceUsdMicros: 1_200n,
    priceShannons: QUOTE.priceShannons,
    feeShannons: 1_500_000n,
    paymentHash: HASH,
    paidAtMs: 1_800_000_000_000,
  },
};
const SERIOUS = new Set(["serious", "critical"]);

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

function fixedSession(state: ChatState, sent?: string[]): ChatSession {
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: () => Promise.resolve(),
    selectModel: () => undefined,
    send: (prompt) => {
      sent?.push(prompt);
      return Promise.resolve();
    },
    checkAgain: () => Promise.resolve(),
    newChat: () => true,
    openChat: () => true,
    stop: () => undefined,
  };
}

const IDLE_TOOL_STATE: ReturnType<ToolRunner["getState"]> = { status: "idle" };
const IDLE_TOOLS: ToolRunner = {
  getState: () => IDLE_TOOL_STATE,
  subscribe: () => () => undefined,
  run: () => Promise.resolve(),
  checkAgain: () => Promise.resolve(),
  reset: () => true,
};

async function show(state: ChatState, sent?: string[], tools?: ToolRunner): Promise<void> {
  await act(async () => {
    root.render(
      <I18nProvider>
        <ChatScreen
          services={{
            session: fixedSession(state, sent),
            history: createChatHistory(
              () => window.localStorage,
              () => 1_800_000_000_000,
            ),
            spending: memorySpending,
            nowMs: () => 1_800_000_000_000,
            ...(tools === undefined ? {} : { tools }),
          }}
        />
      </I18nProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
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

describe("ChatScreen", () => {
  it("shows an attached file as a chip, and sends its text with the message", async () => {
    const sent: string[] = [];
    await show(READY, sent);
    const input = container.querySelector<HTMLInputElement>('input[data-action="attach-file"]');
    if (input === null) throw new Error("no file input");
    Object.defineProperty(input, "files", {
      value: [new File(["const a = 1;"], "a.js", { type: "text/javascript" })],
    });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(container.querySelector("[data-file-chip]")?.textContent).toContain("a.js");
    const area = container.querySelector("textarea");
    expect(area?.value).toBe("");
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
      setValue?.set?.call(area, "Explain it");
      area?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('button[data-action="send"]')?.click();
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("Explain it");
    expect(sent[0]).toContain("[Attached file: a.js]");
    expect(sent[0]).toContain("const a = 1;");
    expect(container.querySelector("[data-file-chip]")).toBeNull();
  });

  it("refuses to send a prompt above the cap and says by how much", async () => {
    await show(READY);
    const area = container.querySelector("textarea");
    const send = container.querySelector(`button[data-action="send"]`);
    const type = (text: string) => {
      act(() => {
        const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
        setValue?.set?.call(area, text);
        area?.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    type("hello");
    expect(send?.hasAttribute("disabled")).toBe(false);
    type("x".repeat(PROMPT_MAX_BYTES + 5));
    expect(send?.hasAttribute("disabled")).toBe(true);
    expect(container.textContent).toContain("shorten it by about 5 characters");
  });

  it("shows the next message's price, fee and simulated label before sending", async () => {
    await show(READY);
    const price = container.querySelector('[data-state="ready"]')?.textContent ?? "";
    expect(price).toContain("fast-chat");
    expect(price).toContain("0.12¢");
    expect(price).toContain(formatCkb(QUOTE.priceShannons));
    expect(price).toContain(formatCkb(QUOTE.feeShannons));
    expect(price).toContain("Simulated price");
    expect(await seriousViolations()).toEqual([]);
  });

  it("shows a paid message's receipt with the fee paid and the payment hash", async () => {
    await show({ ...READY, messages: [MESSAGE] });
    const receipt = container.querySelector("[data-receipt]")?.textContent ?? "";
    expect(receipt).toContain(formatCkb(1_500_000n));
    expect(receipt).toContain(HASH);
    expect(await seriousViolations()).toEqual([]);
  });

  it("shows can't confirm yet with a way to check the same payment again", async () => {
    const unknown: ChatMessage = {
      id: "message-2",
      model: "fast-chat",
      prompt: "Hello",
      status: "unknown",
      answer: "",
      isSimulated: false,
    };
    await show({ ...READY, messages: [unknown], hasPending: true });
    const item = container.querySelector('li[data-state="unknown"]');
    expect(item?.textContent).toContain("We can't confirm yet");
    expect(item?.querySelector("[data-receipt]")).toBeNull();
    expect(item?.querySelector("button")).not.toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it("says which limit stopped a message, and that nothing was paid", async () => {
    const stopped: ChatMessage = {
      id: "message-3",
      model: "fast-chat",
      prompt: "Hello",
      status: "limit-reached",
      answer: "",
      isSimulated: false,
      limit: "MODEL_LIMIT_REACHED",
    };
    const sent: string[] = [];
    await show({ ...READY, messages: [stopped] }, sent);
    const status = container.querySelector('[data-code="MODEL_LIMIT_REACHED"]');
    expect(status?.textContent).toBe(
      "Not sent: over your daily limit for fast-chat. Nothing was paid.",
    );
    // What it costs, where to raise the limit, and a way to send it once raised.
    const actions = container.querySelector("[data-limit-actions]");
    expect(actions?.textContent).toContain("This message costs up to");
    expect(actions?.querySelector("a")?.getAttribute("href")).toBe("#/wallet");
    act(() => {
      [...(actions?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent === "Send it again")
        ?.click();
    });
    expect(sent).toEqual(["Hello"]);
    expect(await seriousViolations()).toEqual([]);
  });
});

describe("chat screen: workspaces", () => {
  const CRYPTO: Workspace = {
    ...PERSONAL,
    id: "ws-crypto",
    name: "Crypto & DeFi",
    icon: "🪙",
    domain: "Crypto",
    isFinance: true,
    agents: [
      {
        id: "a",
        name: "Market Analyst",
        role: "Describe moves.",
        skills: ["web-search", "charts"],
      },
    ],
    starters: ["@Market Analyst What moved today?"],
    createdAtMs: 1,
    updatedAtMs: 1,
  };

  beforeEach(async () => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    spending = { limits: { perModelShannons: new Map() }, spends: [] };
    await getPageWorkspaces().save(CRYPTO);
    getPageWorkspaces().open(CRYPTO.id);
  });

  afterEach(async () => {
    act(() => {
      root.unmount();
    });
    container.remove();
    getPageWorkspaces().open(PERSONAL_ID);
    await getPageWorkspaces().remove(CRYPTO.id);
  });

  it("names the workspace on the message, the agent on the answer, and adds the advice note", async () => {
    const message: ChatMessage = {
      ...MESSAGE,
      workspaceId: CRYPTO.id,
      agentName: "Market Analyst",
    };
    await show({ ...READY, messages: [message] });
    expect(container.querySelector("[data-workspace-tag]")?.textContent).toContain("Crypto & DeFi");
    expect(container.querySelector("[data-agent-name]")?.textContent).toBe("Market Analyst");
    expect(container.querySelector("[data-not-advice]")?.textContent).toContain(
      "Not investment advice",
    );
  });

  it("opens on the workspace's own name and starting prompts", async () => {
    await show(READY);
    expect(container.querySelector("[data-workspace]")?.getAttribute("data-workspace")).toBe(
      CRYPTO.id,
    );
    expect(container.textContent).toContain("@Market Analyst What moved today?");
  });

  it("shows the workspace's paid skills above the composer, without the free charts skill", async () => {
    await show(READY, undefined, IDLE_TOOLS);
    const bar = container.querySelector("[data-skill-bar]");
    expect(
      [...(bar?.querySelectorAll("[data-skill]") ?? [])].map((button) =>
        button.getAttribute("data-skill"),
      ),
    ).toEqual(["web-search"]);
  });

  it("researches a question on the web before sending it when the skill is on", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            tools: [
              {
                name: "web-search",
                priceUsdMicros: "15000",
                priceShannons: "100",
                feeShannons: "1",
                validUntilMs: Number.MAX_SAFE_INTEGER,
              },
            ],
          }),
          { status: 200 },
        ),
      ),
    );
    const ran: string[] = [];
    let toolState: ReturnType<ToolRunner["getState"]> = { status: "idle" };
    const runner: ToolRunner = {
      getState: () => toolState,
      subscribe: () => () => undefined,
      run: (quote, input) => {
        ran.push(`${quote.name}:${input.query ?? ""}`);
        toolState = {
          status: "done",
          tool: quote.name,
          output: { query: input.query, answer: "CKB rose on volume.", sources: [] },
        };
        return Promise.resolve();
      },
      checkAgain: () => Promise.resolve(),
      reset: () => {
        toolState = { status: "idle" };
        return true;
      },
    };
    const sent: string[] = [];
    await show(READY, sent, runner);
    const chip = container.querySelector<HTMLButtonElement>('[data-skill="web-search"]');
    expect(chip?.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      chip?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(chip?.getAttribute("aria-pressed")).toBe("true");
    const area = container.querySelector("textarea");
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
      setValue?.set?.call(area, "What moved CKB today?");
      area?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[data-action="send"]')?.click();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(ran).toEqual(["web-search:What moved CKB today?"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("What moved CKB today?");
    expect(sent[0]).toContain("[Attached file: web-search.md]");
    expect(sent[0]).toContain("CKB rose on volume.");
    vi.unstubAllGlobals();
  });

  it("lists the workspaces in the general chat, and opens one from there", async () => {
    getPageWorkspaces().open(PERSONAL_ID);
    await show(READY);
    const mode = container.querySelector<HTMLButtonElement>(`[data-mode="${CRYPTO.id}"]`);
    expect(mode?.textContent).toContain("Crypto & DeFi");
    await act(async () => {
      mode?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(getPageWorkspaces().opened().id).toBe(CRYPTO.id);
  });

  it("offers a send-once past the workspace budget, with the budget to raise", async () => {
    const message: ChatMessage = {
      ...MESSAGE,
      status: "limit-reached",
      limit: "WORKSPACE_BUDGET_REACHED",
      answer: "",
      workspaceId: CRYPTO.id,
    };
    await show({ ...READY, messages: [message] });
    const actions = container.querySelector("[data-limit-actions]");
    expect(actions?.textContent).toContain("Raise the budget");
    expect(actions?.textContent).toContain("Send once");
    expect(actions?.querySelector("a")?.getAttribute("href")).toBe("#/workspace");
  });
});

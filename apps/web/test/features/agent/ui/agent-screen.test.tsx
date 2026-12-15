// @vitest-environment jsdom
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDocumentStore, type DocumentStore } from "#src/features/agent/agent-documents.ts";
import type { AgentState } from "#src/features/agent/agent-run.ts";
import type { PageAgent } from "#src/features/agent/page-agent.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { AgentScreen } from "#src/features/agent/ui/agent-screen.tsx";
import "#test/support/ant-dom.ts";

vi.mock("#src/shared/node/use-node-status.ts", () => ({
  useNodeStatus: () => ({ phase: "ready", channels: [] }),
}));

const CKB = 100_000_000n;
const CHOOSING: AgentState = {
  phase: "choosing",
  goal: "A guide to learning Spanish",
  output: "document",
  budgetShannons: 30n * CKB,
  stepCapShannons: 10n * CKB,
  steps: [{ title: "Plan", status: "done", answer: "1. a", costShannons: 2n * CKB }],
  spentShannons: 2n * CKB,
  options: ["Costs", "Schedules", "Teachers", "Apps", "Exams", "Travel"],
};

let container: HTMLDivElement;
let root: Root;

function fakeAgent(state: AgentState | undefined) {
  const written: (readonly string[])[] = [];
  const agent: PageAgent = {
    getState: () => state,
    subscribe: () => () => undefined,
    plan: () => undefined,
    write: (picked) => {
      written.push(picked);
    },
    reset: () => undefined,
    stop: () => undefined,
    isStopping: () => false,
    answer: () => undefined,
    offered: () => undefined,
    remaining: () => [],
    resume: () => undefined,
    estimate: (picked) => ({
      messages: picked + 1,
      typicalShannons: BigInt(picked + 1) * 10n * CKB,
      maxShannons: BigInt(picked + 1) * 15n * CKB,
    }),
  };
  return { agent, written };
}

async function show(agent: PageAgent, documents?: DocumentStore): Promise<void> {
  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentScreen agent={agent} {...(documents === undefined ? {} : { documents })} />
      </I18nProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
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

describe("AgentScreen", () => {
  it("starts with one field and the budget folded away", async () => {
    await show(fakeAgent(undefined).agent);
    expect(container.querySelectorAll("textarea")).toHaveLength(1);
    expect(container.querySelector('input[type="number"], .ant-input-number-input')).toBeNull();
  });

  it("offers the plan's options all picked, with the estimate on the Write button", async () => {
    const { agent, written } = fakeAgent(CHOOSING);
    await show(agent);
    const boxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => box.checked)).toEqual([true, true, true, true, true, true]);
    expect(boxes.map((box) => box.disabled)).toEqual([false, false, false, false, false, false]);
    expect(container.querySelector("[data-agent-estimate]")?.textContent).toContain(
      "7 paid messages",
    );
    const write = [...container.querySelectorAll("button")].find((button) =>
      button.textContent.startsWith("Write it, up to"),
    );
    act(() => {
      write?.click();
    });
    expect(written).toEqual([["Costs", "Schedules", "Teachers", "Apps", "Exams", "Travel"]]);
    const results = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(
      results.violations
        .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
        .map((violation) => violation.id),
    ).toEqual([]);
  });
});

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => {
      items.clear();
    },
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe("AgentScreen: documents kept on this device", () => {
  it("lists finished documents, opens one to read and download, and goes back", async () => {
    const storage = memoryStorage();
    const documents = createDocumentStore(
      () => storage,
      () => 1_800_000_000_000,
    );
    documents.save({
      id: "d1",
      title: "Learning Spanish",
      goal: "A guide",
      markdown: "Intro text\n\n## Costs\nSome costs",
      spentShannons: 12n * CKB,
    });
    await show(fakeAgent(undefined).agent, documents);
    const open = container.querySelector<HTMLButtonElement>('[aria-label="Open Learning Spanish"]');
    expect(open).not.toBeNull();
    await act(async () => {
      open?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector("h1")?.textContent).toBe("Learning Spanish");
    expect(container.querySelector("[data-agent-document]")?.textContent).toContain("Some costs");
    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "All documents")
        ?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector("[data-agent-document]")).toBeNull();
    expect(container.querySelector("textarea")).not.toBeNull();
  });
});

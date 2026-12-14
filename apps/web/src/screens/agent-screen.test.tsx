// @vitest-environment jsdom
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentState } from "#src/agent/agent-run.ts";
import type { PageAgent } from "#src/agent/page-agent.ts";
import { I18nProvider } from "#src/i18n/i18n-context.tsx";
import { AgentScreen } from "#src/screens/agent-screen.tsx";
import "#src/test/ant-dom.ts";

vi.mock("#src/node/use-node-status.ts", () => ({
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
  };
  return { agent, written };
}

async function show(agent: PageAgent): Promise<void> {
  await act(async () => {
    root.render(
      <I18nProvider>
        <AgentScreen agent={agent} />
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

  it("offers the plan's options with the first four picked, and writes only those", async () => {
    const { agent, written } = fakeAgent(CHOOSING);
    await show(agent);
    const boxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((box) => box.checked)).toEqual([true, true, true, true, false, false]);
    expect(boxes.map((box) => box.disabled)).toEqual([false, false, false, false, true, true]);
    expect(container.querySelector("[data-agent-estimate]")?.textContent).toContain(
      "Up to 5 paid messages",
    );
    const write = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Write it",
    );
    act(() => {
      write?.click();
    });
    expect(written).toEqual([["Costs", "Schedules", "Teachers", "Apps"]]);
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

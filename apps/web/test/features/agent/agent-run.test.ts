import { PROMPT_MAX_BYTES } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  AGENT_MAX_STEPS,
  AGENT_PLAN_OPTIONS,
  agentDocument,
  fitPrompt,
  parsePlan,
  planAgent,
  planPrompt,
  reportPrompt,
  runAgent,
  stepPrompt,
  writeAgent,
  type AgentAnswer,
  type AgentState,
} from "#src/features/agent/agent-run.ts";
import { answerOf } from "#src/features/agent/page-agent.ts";
import { shownPrompt } from "#src/shared/documents/document-prompt.ts";
import type { ChatMessage } from "#src/features/chat/chat-session.ts";

const CKB = 100_000_000n;
const PLAN = "1. Find options\n2. Compare them\nnot a step\n3) Pick one";

function fakePorts(ceiling: bigint | undefined, answers: (prompt: string) => AgentAnswer) {
  const prompts: string[] = [];
  return {
    prompts,
    ports: {
      ceilingShannons: () => ceiling,
      ask: (prompt: string) => {
        prompts.push(prompt);
        return Promise.resolve(answers(prompt));
      },
    },
  };
}

const paid = (answer: string, cost = 2n * CKB): AgentAnswer => ({
  status: "done",
  answer,
  model: "claude-haiku-5.5",
  costShannons: cost,
});

const input = (budget: bigint, cap = 10n * CKB) => ({
  goal: "Choose a language course",
  budgetShannons: budget * CKB,
  stepCapShannons: cap,
});

describe("runAgent", () => {
  it("plans, pays each step, then the final answer, and counts what was paid", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) =>
      paid(prompt.includes("You plan") ? PLAN : "result"),
    );
    const updates: AgentState[] = [];
    const state = await runAgent(
      input(100n),
      ports,
      (next) => updates.push(next),
      () => false,
    );
    expect(state.stopReason).toBe("done");
    expect(state.steps.map((step) => step.title)).toEqual([
      "Plan",
      "Find options",
      "Compare them",
      "Pick one",
      "Final answer",
    ]);
    expect(prompts).toHaveLength(5);
    expect(state.spentShannons).toBe(10n * CKB);
    expect(prompts[2]).toContain("## Find options\nresult");
    expect(updates.length).toBeGreaterThan(5);
  });

  it("never starts a step whose highest price could pass the budget", async () => {
    // 5 CKB ceiling, 12 budget, 2 paid each: 4 + 5 and 6 + 5 fit, 8 + 5 does not.
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) =>
      paid(prompt.includes("You plan") ? PLAN : "result"),
    );
    const state = await runAgent(
      input(12n),
      ports,
      () => undefined,
      () => false,
    );
    expect(state.stopReason).toBe("budget");
    expect(prompts).toHaveLength(4);
    expect(state.spentShannons).toBe(8n * CKB);
  });

  it("starts nothing when one message could cost more than the per-step limit or no price shows", async () => {
    const dear = fakePorts(11n * CKB, () => paid(PLAN));
    expect(
      (
        await runAgent(
          input(100n),
          dear.ports,
          () => undefined,
          () => false,
        )
      ).stopReason,
    ).toBe("step-cap");
    expect(dear.prompts).toHaveLength(0);
    const none = fakePorts(undefined, () => paid(PLAN));
    expect(
      (
        await runAgent(
          input(100n),
          none.ports,
          () => undefined,
          () => false,
        )
      ).stopReason,
    ).toBe("no-price");
    expect(none.prompts).toHaveLength(0);
  });

  it("stops at the user's request before the next step, and after a step that was not answered", async () => {
    let asked = 0;
    const stopping = fakePorts(1n * CKB, () => {
      asked += 1;
      return paid(PLAN);
    });
    const stopped = await runAgent(
      input(100n),
      stopping.ports,
      () => undefined,
      () => asked >= 1,
    );
    expect(stopped.stopReason).toBe("user");
    expect(stopping.prompts).toHaveLength(1);

    const failing = fakePorts(1n * CKB, (prompt) =>
      prompt.includes("You plan")
        ? paid(PLAN)
        : { status: "unknown", detail: "unknown", costShannons: 2n * CKB },
    );
    const failed = await runAgent(
      input(100n),
      failing.ports,
      () => undefined,
      () => false,
    );
    expect(failed.stopReason).toBe("step-failed");
    expect(failed.spentShannons).toBe(4n * CKB);
    const unconfirmed = fakePorts(3n * CKB, (prompt) =>
      prompt.includes("You plan")
        ? paid(PLAN)
        : { status: "unknown", detail: "unknown", costShannons: 0n },
    );
    const counted = await runAgent(
      input(100n),
      unconfirmed.ports,
      () => undefined,
      () => false,
    );
    expect(counted.spentShannons).toBe(5n * CKB);
    expect(failing.prompts).toHaveLength(2);
  });

  it("stops when the plan has no numbered steps", async () => {
    const { ports } = fakePorts(1n * CKB, () => paid("I cannot help with that."));
    expect(
      (
        await runAgent(
          input(100n),
          ports,
          () => undefined,
          () => false,
        )
      ).stopReason,
    ).toBe("plan-unreadable");
  });
});

describe("agent prompts", () => {
  it("shows a short label in a chat in place of the prompt the agent wrote", () => {
    expect(shownPrompt(planPrompt("Write a\nreport", "document"))).toBe("Write a report");
    expect(shownPrompt(stepPrompt("Write a report", [], "Risks", "document"))).toBe("Risks");
    expect(shownPrompt(reportPrompt("Write a report", [], "answer"))).toBe("Write a report");
  });

  it("asks for the language of the request, not one the model guesses", () => {
    const prompts = [
      planPrompt("A guide to trains", "document"),
      stepPrompt("A guide to trains", [], "Tickets", "document"),
      reportPrompt("A guide to trains", [], "document"),
    ];
    for (const prompt of prompts) {
      expect(prompt).toContain("in the language the user asked in");
      expect(prompt).not.toContain("user's language");
    }
  });

  it("reads numbered steps, at most the most a run writes", () => {
    expect(parsePlan(PLAN)).toEqual(["Find options", "Compare them", "Pick one"]);
    const many = Array.from({ length: 12 }, (_, at) => `${String(at + 1)}. item`).join("\n");
    expect(parsePlan(many)).toHaveLength(AGENT_MAX_STEPS);
    expect(parsePlan("Step 1: **Research**")).toEqual(["Research"]);
  });

  it("keeps every prompt within the service's prompt cap, cutting the oldest work", () => {
    expect(
      new TextEncoder().encode(fitPrompt("head ", "x".repeat(9000), " tail")).length,
    ).toBeLessThanOrEqual(PROMPT_MAX_BYTES);
    const long = [
      { title: "old", status: "done" as const, answer: "é".repeat(5000), costShannons: 0n },
    ];
    const prompt = stepPrompt("goal", long, "next");
    expect(new TextEncoder().encode(prompt).length).toBeLessThanOrEqual(PROMPT_MAX_BYTES);
    expect(prompt).toContain("this step and reply with its result in at most 150 words: next");
  });
});

function withoutReceipt(message: ChatMessage): ChatMessage {
  const copy: { -readonly [K in keyof ChatMessage]?: ChatMessage[K] } = { ...message };
  delete copy.receipt;
  return copy as ChatMessage;
}

describe("answerOf", () => {
  const message = (change: Partial<ChatMessage>): ChatMessage => ({
    id: "m",
    model: "deepseek-v4-pro",
    prompt: "p",
    status: "done",
    answer: "hi",
    isSimulated: false,
    receipt: {
      priceUsdMicros: 1n,
      priceShannons: 3n,
      feeShannons: 1n,
      paymentHash: "0x",
      paidAtMs: 0,
    },
    ...change,
  });

  it("counts a paid answer at its receipt, a refusal at nothing, an unknown at its price", () => {
    expect(answerOf(message({}))).toMatchObject({ status: "done", costShannons: 4n });
    expect(answerOf({ ...withoutReceipt(message({})), status: "no-funds" })).toMatchObject({
      status: "not-charged",
      costShannons: 0n,
    });
    expect(answerOf(message({ status: "unknown" }))).toMatchObject({
      status: "unknown",
      costShannons: 4n,
    });
    expect(answerOf(undefined)).toMatchObject({ status: "not-charged", detail: "BUSY" });
  });
});

describe("document mode", () => {
  it("writes one section per step and ends as one file: title, introduction, then sections", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) => {
      if (prompt.includes("You plan a written document")) return paid("1. Tổng quan\n2. Rủi ro");
      if (prompt.includes('Write only the section "Tổng quan"')) return paid("## Tổng quan\nA");
      if (prompt.includes('Write only the section "Rủi ro"')) return paid("## Rủi ro\nB");
      return paid("# Báo cáo Fiber\nMở đầu.");
    });
    const state = await runAgent(
      { ...input(100n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    expect(state.stopReason).toBe("done");
    expect(
      prompts.slice(1).every((prompt) => prompt.includes("Never say you cannot create files")),
    ).toBe(true);
    expect(agentDocument(state)).toEqual({
      title: "Báo cáo Fiber",
      markdown: "Mở đầu.\n\n## Tổng quan\nA\n\n## Rủi ro\nB",
    });
  });

  it("gives no file for a run that stopped before its final answer was paid", async () => {
    const { ports } = fakePorts(5n * CKB, () => paid("1. One\n2. Two\n3. Three"));
    const state = await runAgent(
      { ...input(12n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    expect(state.stopReason).toBe("budget");
    expect(agentDocument(state)).toBeUndefined();
  });
});

describe("planAgent and writeAgent", () => {
  const OPTIONS = Array.from(
    { length: 12 },
    (_, at) =>
      `${String(at + 1)}. ${["Costs", "Schedules", "Teachers", "Apps", "Exams", "Travel"][at] ?? `Extra ${String(at)}`}`,
  ).join("\n");

  it("pays for the plan only, then waits with at most the options a plan offers", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, () => paid(OPTIONS));
    const planned = await planAgent(
      { ...input(100n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    expect(planned.phase).toBe("choosing");
    expect(planned.options).toHaveLength(AGENT_PLAN_OPTIONS);
    expect(planned.options?.slice(0, 6)).toEqual([
      "Costs",
      "Schedules",
      "Teachers",
      "Apps",
      "Exams",
      "Travel",
    ]);
    expect(prompts).toHaveLength(1);
    expect(planned.spentShannons).toBe(2n * CKB);
  });

  it("continues a section that stopped at the length one message allows, as one section", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) => {
      if (prompt.includes("You plan")) return paid(OPTIONS);
      if (prompt.includes("the answer stopped")) return paid(" and the end.");
      if (prompt.includes("Write only the section"))
        return { ...paid("## Costs\nThe start"), isCut: true };
      return paid("# Title\nIntro");
    });
    const planned = await planAgent(
      { ...input(100n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    const done = await writeAgent(
      planned,
      ["Costs"],
      ports,
      () => undefined,
      () => false,
    );
    expect(done.stopReason).toBe("done");
    expect(done.steps.map((step) => step.title)).toEqual(["Plan", "Costs", "Final answer"]);
    expect(done.steps[1]?.answer).toBe("## Costs\nThe start and the end.");
    expect(done.steps[1]?.costShannons).toBe(4n * CKB);
    expect(prompts).toHaveLength(4);
  });

  it("asks for more when the budget runs short, and goes on with what is allowed", async () => {
    const { ports } = fakePorts(5n * CKB, (prompt) =>
      paid(prompt.includes("You plan") ? OPTIONS : "text"),
    );
    const planned = await planAgent(
      { ...input(100n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    const needs: bigint[] = [];
    const asking = {
      ...ports,
      askMore: (needed: bigint) => {
        needs.push(needed);
        return Promise.resolve(needed);
      },
    };
    const done = await writeAgent(
      { ...planned, budgetShannons: planned.spentShannons + 5n * CKB },
      ["Costs", "Travel"],
      asking,
      () => undefined,
      () => false,
    );
    expect(done.stopReason).toBe("done");
    expect(needs.length).toBeGreaterThan(0);
    expect(done.waitingFor).toBeUndefined();
  });

  it("continues a stopped run with what is left, in the order picked", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, () => paid("text"));
    const stopped: AgentState = {
      phase: "finished",
      goal: "A guide",
      output: "document",
      budgetShannons: 6n * CKB,
      steps: [
        { title: "Plan", status: "done", answer: "1. a", costShannons: 2n * CKB },
        { title: "Costs", status: "done", answer: "costs", costShannons: 2n * CKB },
        { title: "Travel", status: "not-charged", answer: "", costShannons: 0n, detail: "x" },
      ],
      spentShannons: 4n * CKB,
      picked: ["Costs", "Travel"],
      stopReason: "step-not-charged",
    };
    const done = await writeAgent(
      { ...stopped, budgetShannons: 100n * CKB },
      ["Costs", "Travel"],
      ports,
      () => undefined,
      () => false,
    );
    expect(done.stopReason).toBe("done");
    expect(done.steps.map((step) => step.title)).toEqual([
      "Plan",
      "Costs",
      "Travel",
      "Final answer",
    ]);
    expect(prompts).toHaveLength(2);
  });

  it("writes only the picked items, then the closing part", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) =>
      paid(prompt.includes("You plan") ? OPTIONS : "text"),
    );
    const planned = await planAgent(
      { ...input(100n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    const done = await writeAgent(
      planned,
      ["Exams", "  ", "Costs", "Apps", "Travel", "Teachers"],
      ports,
      () => undefined,
      () => false,
    );
    expect(done.stopReason).toBe("done");
    expect(done.options).toBeUndefined();
    expect(done.steps.map((step) => step.title)).toEqual([
      "Plan",
      "Exams",
      "Costs",
      "Apps",
      "Travel",
      "Teachers",
      "Final answer",
    ]);
    expect(prompts).toHaveLength(7);
    expect(done.spentShannons).toBe(14n * CKB);
  });

  it("keeps the plan's cost against the budget, and stops before a step that could go over", async () => {
    const { ports, prompts } = fakePorts(5n * CKB, (prompt) =>
      paid(prompt.includes("You plan") ? OPTIONS : "text", 5n * CKB),
    );
    const planned = await planAgent(
      { ...input(12n), output: "document" },
      ports,
      () => undefined,
      () => false,
    );
    const done = await writeAgent(
      planned,
      ["Costs", "Apps"],
      ports,
      () => undefined,
      () => false,
    );
    expect(done.stopReason).toBe("budget");
    expect(prompts).toHaveLength(2);
    expect(done.spentShannons).toBe(10n * CKB);
  });
});

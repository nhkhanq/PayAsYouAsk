import { PROMPT_MAX_BYTES, promptByteLength } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import {
  CHART_INSTRUCTION,
  CONTEXT_MAX_BYTES,
  mentionedAgent,
  PERSONAL,
  readWorkspace,
  skillsOf,
  withContext,
  withoutContext,
  workspaceContext,
  workspaceIdOf,
  workspaceProblem,
  type Workspace,
  type WorkspaceDraft,
} from "#src/features/workspaces/workspace.ts";

const WORKSPACE: Workspace = {
  id: "ws-1",
  name: "Shop",
  icon: "🛍️",
  domain: "Online shop",
  instructions: "Be brief.",
  notes: "We ship in two days.",
  agents: [
    { id: "a", name: "Customer Reply", role: "Answer politely." },
    { id: "b", name: "Customer", role: "Short." },
  ],
  starters: ["Hello"],
  createdAtMs: 1,
  updatedAtMs: 2,
};

const draftOf = (workspace: Workspace): WorkspaceDraft => {
  const { id, createdAtMs, updatedAtMs, ...draft } = workspace;
  expect([id, createdAtMs, updatedAtMs]).toHaveLength(3);
  return draft;
};

describe("workspace context", () => {
  it("carries the field, instructions and notes, and the named agent's role", () => {
    const context = workspaceContext(WORKSPACE, WORKSPACE.agents[0]);
    expect(context).toContain("Online shop");
    expect(context).toContain("Be brief.");
    expect(context).toContain("We ship in two days.");
    expect(context).toContain("You are Customer Reply: Answer politely.");
  });

  it("is empty in Personal", () => {
    expect(workspaceContext({ ...PERSONAL, notes: "ignored" })).toBe("");
  });

  it("comes off again for display", () => {
    const sent = withContext(workspaceContext(WORKSPACE), "Where is my order?", PROMPT_MAX_BYTES);
    expect(sent).not.toBe("Where is my order?");
    expect(withoutContext(sent)).toBe("Where is my order?");
    expect(withoutContext("plain")).toBe("plain");
  });

  it("is cut so the whole message stays within the cap, keeping all of what was typed", () => {
    const context = workspaceContext({ ...WORKSPACE, notes: "ệ".repeat(3000) });
    const typed = "x".repeat(PROMPT_MAX_BYTES - 200);
    const sent = withContext(context, typed, PROMPT_MAX_BYTES);
    expect(promptByteLength(sent)).toBeLessThanOrEqual(PROMPT_MAX_BYTES);
    expect(withoutContext(sent)).toBe(typed);
  });

  it("is left out when what was typed fills the cap alone", () => {
    const typed = "x".repeat(PROMPT_MAX_BYTES);
    expect(withContext(workspaceContext(WORKSPACE), typed, PROMPT_MAX_BYTES)).toBe(typed);
  });
});

describe("mentions", () => {
  it("finds the agent named after @, the longest name first, in any case", () => {
    expect(mentionedAgent("hi @customer reply, where?", WORKSPACE.agents)?.name).toBe(
      "Customer Reply",
    );
    expect(mentionedAgent("@Customer help", WORKSPACE.agents)?.name).toBe("Customer");
  });

  it("treats an unknown name, or a name inside a longer word, as plain text", () => {
    expect(mentionedAgent("@Nobody hi", WORKSPACE.agents)).toBeUndefined();
    expect(mentionedAgent("@Customers hi", WORKSPACE.agents)).toBeUndefined();
    expect(mentionedAgent("no mention", WORKSPACE.agents)).toBeUndefined();
  });
});

describe("workspace drafts", () => {
  it("accepts a complete workspace", () => {
    expect(workspaceProblem(draftOf(WORKSPACE))).toBeUndefined();
  });

  it("refuses notes that leave less than half of a message for the user", () => {
    const notes = "n".repeat(CONTEXT_MAX_BYTES);
    expect(workspaceProblem({ ...draftOf(WORKSPACE), notes })).toBe("CONTEXT_TOO_LONG");
  });

  it("refuses a missing name, duplicate agents and a zero budget", () => {
    const draft = draftOf(WORKSPACE);
    expect(workspaceProblem({ ...draft, name: " " })).toBe("NAME_MISSING");
    const twins = [
      { id: "1", name: "Ann", role: "" },
      { id: "2", name: "ann", role: "" },
    ];
    expect(workspaceProblem({ ...draft, agents: twins })).toBe("AGENT_NAME_TAKEN");
    expect(workspaceProblem({ ...draft, dailyBudgetShannons: 0n })).toBe("BUDGET_INVALID");
    const six = Array.from({ length: 6 }, (_, at) => ({
      id: String(at),
      name: `A${String(at)}`,
      role: "",
    }));
    expect(workspaceProblem({ ...draft, agents: six })).toBe("TOO_MANY_AGENTS");
  });
});

describe("reading workspaces back", () => {
  it("reads what was saved, budget included", () => {
    const saved = { ...WORKSPACE, dailyBudgetShannons: 5n, isFinance: true };
    expect(readWorkspace(saved)).toEqual(saved);
  });

  it("skips damaged entries and never reads one as Personal", () => {
    expect(readWorkspace({ ...WORKSPACE, agents: "x" })).toBeUndefined();
    expect(readWorkspace({ ...WORKSPACE, dailyBudgetShannons: -1n })).toBeUndefined();
    expect(readWorkspace({ ...WORKSPACE, id: "personal" })).toBeUndefined();
    expect(readWorkspace(null)).toBeUndefined();
  });

  it("gives an item of a deleted workspace to Personal", () => {
    expect(workspaceIdOf("ws-1", [PERSONAL, WORKSPACE])).toBe("ws-1");
    expect(workspaceIdOf("gone", [PERSONAL, WORKSPACE])).toBe("personal");
    expect(workspaceIdOf(undefined, [PERSONAL, WORKSPACE])).toBe("personal");
  });
});

describe("agent skills", () => {
  const skilled: Workspace = {
    ...WORKSPACE,
    agents: [
      { id: "a", name: "Analyst", role: "Read numbers.", skills: ["web-search", "charts"] },
      { id: "b", name: "Writer", role: "Write.", skills: ["summarize-page"] },
    ],
  };

  it("are the named agent's own, or every agent's when none is named", () => {
    expect(skillsOf(skilled, skilled.agents[1])).toEqual(["summarize-page"]);
    expect(skillsOf(skilled)).toEqual(["web-search", "summarize-page", "charts"]);
    expect(skillsOf(WORKSPACE)).toEqual([]);
  });

  it("read a saved page reader as the page summarizer", () => {
    const saved = readWorkspace({
      ...WORKSPACE,
      agents: [{ id: "c", name: "Old", role: "Read.", skills: ["fetch-page", "unknown"] }],
    });
    expect(saved?.agents[0]?.skills).toEqual(["summarize-page"]);
  });

  it("put the chart instruction in the context only when charts are a skill", () => {
    expect(workspaceContext(skilled, skilled.agents[0])).toContain(CHART_INSTRUCTION);
    expect(workspaceContext(skilled, skilled.agents[1])).not.toContain(CHART_INSTRUCTION);
  });

  it("are read back without unknown names", () => {
    const read = readWorkspace({
      ...skilled,
      agents: [{ id: "a", name: "A", role: "", skills: ["charts", "hack", 3] }],
    });
    expect(read?.agents[0]?.skills).toEqual(["charts"]);
  });
});

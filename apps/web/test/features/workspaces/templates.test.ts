import { describe, expect, it } from "vitest";
import { WORKSPACE_TEMPLATES } from "#src/features/workspaces/templates.ts";
import { mentionedAgent, workspaceProblem } from "#src/features/workspaces/workspace.ts";

describe("workspace templates", () => {
  it("offers the five fields, each a valid workspace with three agents and six starters", () => {
    expect(WORKSPACE_TEMPLATES.map((template) => template.id)).toEqual([
      "crypto",
      "programming",
      "marketing",
      "selling",
      "research",
    ]);
    for (const { draft } of WORKSPACE_TEMPLATES) {
      expect(workspaceProblem(draft)).toBeUndefined();
      expect(draft.agents).toHaveLength(3);
      expect(draft.starters).toHaveLength(6);
      for (const agent of draft.agents) {
        expect(agent.role).not.toBe("");
        expect(agent.model !== undefined || agent.opens !== undefined).toBe(true);
      }
    }
  });

  it("marks Crypto & DeFi as financial, so its answers carry the advice note", () => {
    const crypto = WORKSPACE_TEMPLATES.find((template) => template.id === "crypto");
    expect(crypto?.draft.isFinance).toBe(true);
    expect(crypto?.draft.instructions).toContain("Not investment advice");
  });

  it("hands app, picture and report requests to their screens", () => {
    const opens = WORKSPACE_TEMPLATES.flatMap(({ draft }) =>
      draft.agents.flatMap((agent) => (agent.opens === undefined ? [] : [agent.name, agent.opens])),
    );
    expect(opens).toEqual([
      "App Builder",
      "build",
      "Social Designer",
      "images",
      "Shop Designer",
      "build",
      "Report Writer",
      "agent",
    ]);
  });

  it("names a real agent in every starter that mentions one", () => {
    for (const { draft } of WORKSPACE_TEMPLATES) {
      for (const starter of draft.starters.filter((text) => text.startsWith("@"))) {
        expect(mentionedAgent(starter, draft.agents)).toBeDefined();
      }
    }
  });
});

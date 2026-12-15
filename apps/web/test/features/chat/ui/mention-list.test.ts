import { describe, expect, it } from "vitest";
import { mentionOptions, withMention } from "#src/features/chat/ui/mention-list.tsx";

const AGENTS = [
  { id: "a", name: "Market Analyst", role: "" },
  { id: "b", name: "Risk Checker", role: "" },
];

describe("mention list", () => {
  it("lists the agents a trailing @ may name", () => {
    expect(mentionOptions("hello @", AGENTS)?.map((agent) => agent.name)).toEqual([
      "Market Analyst",
      "Risk Checker",
    ]);
    expect(mentionOptions("@ma", AGENTS)?.map((agent) => agent.name)).toEqual(["Market Analyst"]);
  });

  it("stays closed without a trailing mention, inside a word, or once a name is complete", () => {
    expect(mentionOptions("hello", AGENTS)).toBeUndefined();
    expect(mentionOptions("mail@ma", AGENTS)).toBeUndefined();
    expect(mentionOptions("@Zed", AGENTS)).toBeUndefined();
    expect(mentionOptions("@Risk Checker", AGENTS)).toBeUndefined();
  });

  it("completes the name being typed", () => {
    const [first] = AGENTS;
    expect(first === undefined ? "" : withMention("hi @ma", first)).toBe("hi @Market Analyst ");
  });
});

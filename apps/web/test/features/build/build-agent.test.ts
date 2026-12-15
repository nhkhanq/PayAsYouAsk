import { APP_PROMPT_MAX_BYTES, PROMPT_MAX_BYTES, promptByteLength } from "@payasyouask/core";
import { describe, expect, it } from "vitest";
import type { AgentAnswer } from "#src/features/agent/agent-run.ts";
import { BUILD_REQUEST_MAX_LENGTH, fitFiles, parseBuildPlan, planPrompt } from "#src/features/build/build-prompts.ts";
import { buildApp, changeApp, filesLeft, MAX_FIX_STEPS, resumeBuild, type BuildKind, type BuildPorts, type BuildState } from "#src/features/build/build-agent.ts";
import type { ProjectFiles } from "#src/features/build/project.ts";

const PLAN_COST = 1_000n;
const CODE_COST = 10_000n;

const done = (answer: string, costShannons = CODE_COST): AgentAnswer => ({
  status: "done",
  answer,
  model: "coder:app",
  costShannons,
});

const file = (path: string, content: string): string =>
  `--- FILE: ${path} ---\n${content}\n--- END FILE ---\n`;

type Asked = { readonly prompt: string; readonly kind: BuildKind };

function fakePorts(options: {
  readonly answers: readonly AgentAnswer[];
  readonly checks?: readonly (readonly string[])[];
  readonly ceilings?: Partial<Record<BuildKind, bigint | undefined>>;
  readonly onAsk?: (asked: Asked) => void;
}) {
  const asked: Asked[] = [];
  const checked: ProjectFiles[] = [];
  let answer = 0;
  let check = 0;
  const ports: BuildPorts = {
    ceilingShannons: (kind) => {
      const ceilings = options.ceilings ?? {};
      return Object.hasOwn(ceilings, kind)
        ? ceilings[kind]
        : kind === "plan"
          ? PLAN_COST
          : CODE_COST;
    },
    ask: (prompt, kind) => {
      asked.push({ prompt, kind });
      options.onAsk?.({ prompt, kind });
      const next = options.answers[answer];
      answer += 1;
      return Promise.resolve(
        next ?? { status: "not-charged", detail: "NO_MORE", costShannons: 0n },
      );
    },
    check: (files) => {
      checked.push(files);
      const result = options.checks?.[check] ?? [];
      check += 1;
      return Promise.resolve(result);
    },
  };
  return { ports, asked, checked };
}

const INPUT = {
  request: "A tip calculator with confetti",
  budgetShannons: 100_000n,
  stepCapShannons: 20_000n,
};

const PLAN = [
  "FILE src/App.tsx: the app",
  "FILE src/components/Board.tsx: the board",
  "PACKAGE canvas-confetti@1.9.3",
].join("\n");

const ONE = "FILE src/App.tsx: all";
// Every plan writes App and the styles: two code steps at least.
const STYLES = done(`--- FILE: src/styles.css ---\nbody { margin: 0; }\n--- END FILE ---`);

const run = (
  ports: BuildPorts,
  shouldStop: () => boolean = () => false,
  input: typeof INPUT = INPUT,
) => {
  const states: BuildState[] = [];
  const result = buildApp(input, ports, (state) => states.push(state), shouldStop);
  return { result, states };
};

describe("planPrompt", () => {
  it("fits the message cap with the longest request, in three-byte characters", () => {
    const longest = "ệ".repeat(BUILD_REQUEST_MAX_LENGTH);
    expect(promptByteLength(planPrompt(longest))).toBeLessThanOrEqual(PROMPT_MAX_BYTES);
  });
});

describe("parseBuildPlan", () => {
  it("takes no package from a line that says there is none", () => {
    for (const line of [
      "PACKAGE none@none",
      "PACKAGE null",
      "PACKAGE None",
      "PACKAGE no@latest",
      "PACKAGE @types/canvas-confetti@1.9.0",
    ]) {
      expect(parseBuildPlan(`FILE src/App.tsx: the app\n${line}`).packages).toEqual([]);
    }
  });

  it("reads planned files with their purpose and packages, App first and the styles last", () => {
    expect(
      parseBuildPlan(
        [
          "1. FILE src/lib/score.ts: logic",
          "- FILE src/App.tsx - the app",
          "FILE index.html: written by the app itself",
          "FILE ../bad.js: no",
          "PACKAGE canvas-confetti@^1.9.3",
          "PACKAGE react@18",
          "PACKAGE @scope/pkg",
        ].join("\n"),
      ),
    ).toEqual({
      files: [
        { path: "src/App.tsx", purpose: "the app" },
        { path: "src/lib/score.ts", purpose: "logic" },
        { path: "src/styles.css", purpose: "all the styles" },
      ],
      packages: [
        { name: "canvas-confetti", version: "1.9.3" },
        { name: "@scope/pkg", version: "latest" },
      ],
    });
  });

  it("plans App and its styles when the plan cannot be read", () => {
    expect(parseBuildPlan("Sure! Here is my plan.").files).toEqual([
      { path: "src/App.tsx", purpose: "the whole app" },
      { path: "src/styles.css", purpose: "all the styles" },
    ]);
  });
});

describe("buildApp", () => {
  it("pays a plan, then one step per file, checks the app and finishes", async () => {
    const { ports, asked, checked } = fakePorts({
      answers: [
        done(PLAN, PLAN_COST),
        done(file("src/App.tsx", 'import { Board } from "./components/Board";')),
        done(file("src/components/Board.tsx", 'import confetti from "canvas-confetti";')),
        STYLES,
      ],
    });
    const { result } = run(ports);
    const state = await result;
    expect(state.stopReason).toBe("done");
    expect(state.steps.map((step) => [step.kind, step.title, step.status])).toEqual([
      ["plan", "Plan", "done"],
      ["write", "src/App.tsx", "done"],
      ["write", "src/components/Board.tsx", "done"],
      ["write", "src/styles.css", "done"],
    ]);
    expect(asked.map((entry) => entry.kind)).toEqual(["plan", "code", "code", "code"]);
    expect(Object.keys(state.files).sort()).toEqual([
      "index.html",
      "package.json",
      "src/App.tsx",
      "src/components/Board.tsx",
      "src/main.tsx",
      "src/styles.css",
    ]);
    // The scaffold and the packages are written by the app itself, without a paid step.
    expect(JSON.parse(state.files["package.json"] ?? "{}")).toEqual({
      private: true,
      dependencies: { react: "19.3.1", "react-dom": "19.3.1", "canvas-confetti": "1.9.3" },
    });
    expect(state.files["src/main.tsx"]).toContain('import App from "./App";');
    expect(state.spentShannons).toBe(PLAN_COST + 3n * CODE_COST);
    expect(checked).toHaveLength(1);
    expect(asked[2]?.prompt).toContain("--- FILE: src/App.tsx ---");
    expect(asked[2]?.prompt).toContain("Write only the file src/components/Board.tsx");
    for (const { prompt, kind } of asked) {
      expect(promptByteLength(prompt)).toBeLessThanOrEqual(
        kind === "plan" ? PROMPT_MAX_BYTES : APP_PROMPT_MAX_BYTES,
      );
    }
  });

  it("pays a fix step for what the check found, then checks again", async () => {
    const { ports, asked } = fakePorts({
      answers: [
        done(ONE, PLAN_COST),
        done(file("src/App.tsx", "<p>broken</p>")),
        STYLES,
        done(file("src/App.tsx", "<p>fixed</p>")),
      ],
      checks: [["ReferenceError: score is not defined"], []],
    });
    const state = await run(ports).result;
    expect(state.stopReason).toBe("done");
    expect(state.steps.at(-1)).toMatchObject({
      kind: "fix",
      status: "done",
      changed: ["src/App.tsx"],
    });
    expect(asked.at(-1)?.prompt).toContain("ReferenceError: score is not defined");
    expect(state.files["src/App.tsx"]).toBe("<p>fixed</p>\n");
    expect(state.problems).toEqual([]);
  });

  it("stops after the most fix steps, keeping the app and what is still wrong", async () => {
    const broken = ["TypeError: x is null"];
    const { ports } = fakePorts({
      answers: [
        done(ONE, PLAN_COST),
        done(file("src/App.tsx", "<p>x</p>")),
        STYLES,
        ...Array.from({ length: MAX_FIX_STEPS }, () => done(file("src/App.tsx", "<p>x</p>"))),
      ],
      checks: Array.from({ length: 1 + MAX_FIX_STEPS }, () => broken),
    });
    const state = await run(ports).result;
    expect(state.stopReason).toBe("still-broken");
    expect(state.steps.filter((step) => step.kind === "fix")).toHaveLength(MAX_FIX_STEPS);
    expect(state.problems).toEqual(broken);
    expect(state.files["src/App.tsx"]).toBe("<p>x</p>\n");
  });

  it("refuses before paying anything when one code step could pass the per-step limit", async () => {
    const { ports, asked } = fakePorts({ answers: [], ceilings: { code: 30_000n } });
    const state = await run(ports).result;
    expect(state.stopReason).toBe("step-cap");
    expect(asked).toEqual([]);
  });

  it("never starts a step whose highest price could pass the budget", async () => {
    const { ports, asked } = fakePorts({
      answers: [
        done("FILE src/App.tsx: a\nFILE src/b.ts: b\nFILE src/c.ts: c", PLAN_COST),
        done(file("src/App.tsx", "<p>1</p>")),
        done(file("src/b.ts", "1;")),
      ],
    });
    const states: BuildState[] = [];
    const state = await buildApp(
      { ...INPUT, budgetShannons: PLAN_COST + 2n * CODE_COST + CODE_COST - 1n },
      ports,
      (next) => states.push(next),
      () => false,
    );
    expect(state.stopReason).toBe("budget");
    expect(asked).toHaveLength(3);
    expect(state.spentShannons).toBeLessThanOrEqual(state.budgetShannons);
  });

  it("stops when asked, after the step being paid", async () => {
    let isStopAsked = false;
    const { ports, asked } = fakePorts({
      answers: [done(PLAN, PLAN_COST), done(file("src/App.tsx", "<p>1</p>"))],
      onAsk: ({ kind }) => {
        if (kind === "code") isStopAsked = true;
      },
    });
    const state = await run(ports, () => isStopAsked).result;
    expect(state.stopReason).toBe("user");
    expect(asked).toHaveLength(2);
    expect(state.files["src/App.tsx"]).toBe("<p>1</p>\n");
  });

  it("counts a step it cannot confirm at its highest price, and stops", async () => {
    const { ports } = fakePorts({
      answers: [done(PLAN, PLAN_COST), { status: "unknown", detail: "unknown", costShannons: 0n }],
    });
    const state = await run(ports).result;
    expect(state.stopReason).toBe("step-failed");
    expect(state.steps.at(-1)).toMatchObject({ status: "unknown", costShannons: CODE_COST });
    expect(state.spentShannons).toBe(PLAN_COST + CODE_COST);
  });

  it("pays a continue step for a file the answer stopped inside, and joins the two", async () => {
    const { ports, asked } = fakePorts({
      answers: [
        done(ONE, PLAN_COST),
        done(`${file("src/App.tsx", "<p>ok</p>")}--- FILE: src/extra.ts ---\nhalf(`),
        done("1);\n--- END FILE ---"),
        STYLES,
      ],
    });
    const state = await run(ports).result;
    expect(state.files["src/extra.ts"]).toBe("half(1);\n");
    expect(state.steps.map((step) => [step.kind, step.detail])).toEqual([
      ["plan", undefined],
      ["write", "CUT"],
      ["continue", undefined],
      ["write", undefined],
    ]);
    expect(asked[2]?.prompt).toContain("You were writing src/extra.ts and the answer stopped");
  });

  it("asks the user after the plan, and spends only what they approved", async () => {
    let asked: bigint | undefined;
    const { ports } = fakePorts({
      answers: [done(ONE, PLAN_COST), done(file("src/App.tsx", "<p>ok</p>")), STYLES],
    });
    const approving = {
      ...ports,
      approve: (estimate: { readonly maxShannons: bigint }) => {
        asked = estimate.maxShannons;
        return Promise.resolve(undefined);
      },
    };
    const state = await run(approving).result;
    expect(asked).toBeGreaterThan(0n);
    expect(state.stopReason).toBe("user");
    expect(state.steps.map((step) => step.kind)).toEqual(["plan"]);
  });

  it("asks for more instead of stopping when the budget runs short", async () => {
    const needs: bigint[] = [];
    const { ports } = fakePorts({
      answers: [done(ONE, PLAN_COST), done(file("src/App.tsx", "<p>ok</p>")), STYLES],
    });
    const asking = {
      ...ports,
      askMore: (needed: bigint) => {
        needs.push(needed);
        return Promise.resolve(needed);
      },
    };
    const state = await run(asking, () => false, { ...INPUT, budgetShannons: PLAN_COST + 1n })
      .result;
    // Each step that did not fit asked for exactly what it lacked.
    expect(needs).toHaveLength(2);
    expect(state.stopReason).toBe("done");
  });

  it("stops when the paid steps gave no file at all", async () => {
    const { ports } = fakePorts({
      answers: [done(ONE, PLAN_COST), done("I cannot do that."), done("Nor that.")],
    });
    const state = await run(ports).result;
    expect(state.stopReason).toBe("nothing-written");
    // Only the scaffold the app writes itself: nothing a paid step gave.
    expect(Object.keys(state.files).sort()).toEqual(["index.html", "package.json", "src/main.tsx"]);
  });
});

describe("resumeBuild", () => {
  it("writes only the planned files a stopped build has not written, then checks", async () => {
    let isStopAsked = false;
    const stoppedAfter = fakePorts({
      answers: [done(PLAN, PLAN_COST), done(file("src/App.tsx", "<p>1</p>"))],
      onAsk: ({ kind }) => {
        if (kind === "code") isStopAsked = true;
      },
    });
    const stopped = await run(stoppedAfter.ports, () => isStopAsked).result;
    expect(stopped.stopReason).toBe("user");
    expect(filesLeft(stopped).map((target) => target.path)).toEqual([
      "src/components/Board.tsx",
      "src/styles.css",
    ]);
    const { ports, asked, checked } = fakePorts({
      answers: [done(file("src/components/Board.tsx", "x")), STYLES],
    });
    const resumed = await resumeBuild(
      stopped,
      10n * CODE_COST,
      ports,
      () => undefined,
      () => false,
    );
    expect(resumed.stopReason).toBe("done");
    expect(asked.map((entry) => entry.prompt.includes("Write only the file"))).toEqual([
      true,
      true,
    ]);
    expect(filesLeft(resumed)).toEqual([]);
    expect(resumed.files["src/App.tsx"]).toBe("<p>1</p>\n");
    expect(checked).toHaveLength(1);
  });
});

describe("changeApp", () => {
  it("pays one step for a change, applies writes and deletions, and checks again", async () => {
    const before: BuildState = {
      phase: "finished",
      request: "A game",
      files: { "index.html": "<p>old</p>", "old.js": "1;" },
      packages: [],
      steps: [{ kind: "plan", title: "Plan", status: "done", costShannons: PLAN_COST }],
      spentShannons: PLAN_COST,
      budgetShannons: 50_000n,
      stepCapShannons: 20_000n,
      problems: [],
      stopReason: "done",
    };
    const { ports, asked } = fakePorts({
      answers: [done(`${file("index.html", "<p>red</p>")}--- DELETE: old.js ---\n`)],
    });
    const state = await changeApp(
      before,
      { instruction: "Make it red", budgetShannons: 50_000n, stepCapShannons: 20_000n },
      ports,
      () => undefined,
      () => false,
    );
    expect(state.stopReason).toBe("done");
    expect(state.files).toEqual({ "index.html": "<p>red</p>\n" });
    expect(state.steps.map((step) => step.kind)).toEqual(["plan", "edit"]);
    expect(state.steps.at(-1)?.changed).toEqual(["index.html", "old.js"]);
    // Each run has its own budget: only the change counts against this one.
    expect(state.spentShannons).toBe(CODE_COST);
    expect(asked[0]?.prompt).toContain("Make this change: Make it red");
    expect(asked[0]?.prompt).toContain("<p>old</p>");
  });
});

describe("fitFiles", () => {
  it("shows whole files while they fit, the preferred one first, and names the rest", () => {
    const files = { "index.html": "a".repeat(50), "big.js": "b".repeat(500), "small.js": "c" };
    const text = fitFiles(files, 200, "small.js");
    expect(text.indexOf("small.js")).toBeLessThan(text.indexOf("index.html"));
    expect(text).toContain("a".repeat(50));
    expect(text).not.toContain("b".repeat(500));
    expect(text).toContain("(left out to fit: big.js, 500 bytes)");
    expect(promptByteLength(text)).toBeLessThanOrEqual(200);
  });
});

// @vitest-environment jsdom
import axe from "axe-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BuildState } from "#src/features/app-builder/build-agent.ts";
import type { SavedProject } from "#src/features/app-builder/builder-store.ts";
import type { BuilderView, PageBuilder } from "#src/features/app-builder/page-builder.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import type { ChatQuote } from "#src/shared/api/service-client.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { BuildScreen } from "#src/features/app-builder/ui/build-screen.tsx";
import "#test/support/ant-dom.ts";

const nodeStatus = vi.hoisted((): { current: object } => ({
  current: { phase: "ready", channels: [] },
}));

vi.mock("#src/shared/node/use-node-status.ts", () => ({
  useNodeStatus: () => nodeStatus.current,
}));

const CKB = 100_000_000n;

const quoteOf = (model: string, priceCkb: bigint): ChatQuote => ({
  model,
  kind: "chat",
  priceUsdMicros: 1000n,
  priceShannons: priceCkb * CKB,
  feeShannons: 0n,
  validUntilMs: Number.MAX_SAFE_INTEGER,
});

const AUTO = quoteOf("auto", 1n);
const READY: QuoteView = {
  kind: "ready",
  isSimulated: false,
  quotes: [AUTO],
  model: "auto",
  quote: AUTO,
  appQuotes: [quoteOf("claude-haiku-5.5:app", 3n), quoteOf("kimi-k3:app", 5n)],
};

const WRITTEN: BuildState = {
  phase: "running",
  request: "A tip calculator",
  files: { "index.html": "<p>Tips</p>", "main.js": "console.log(1);" },
  packages: [],
  steps: [
    { kind: "plan", title: "Plan", status: "done", costShannons: CKB, model: "auto" },
    {
      kind: "write",
      title: "index.html",
      status: "done",
      costShannons: 3n * CKB,
      model: "claude-haiku-5.5:app",
      changed: ["index.html"],
    },
    {
      kind: "write",
      title: "main.js",
      status: "done",
      costShannons: 3n * CKB,
      model: "claude-haiku-5.5:app",
      changed: ["main.js"],
      detail: "CUT",
    },
  ],
  spentShannons: 7n * CKB,
  budgetShannons: 24n * CKB,
  stepCapShannons: 3n * CKB,
  problems: [],
};

const FINISHED: BuildState = { ...WRITTEN, phase: "finished", stopReason: "done" };

const PROJECT: SavedProject = {
  id: "p1",
  title: "A tip calculator",
  updatedAtMs: 0,
  state: FINISHED,
  versions: [
    { kind: "write", label: "index.html", atMs: 0, files: { "index.html": "<p>Tips</p>" } },
    { kind: "write", label: "main.js", atMs: 1, files: FINISHED.files },
  ],
};

let container: HTMLDivElement;
let root: Root;

function fakeBuilder(view: BuilderView) {
  const started: { readonly request: string }[] = [];
  const changed: { readonly instruction: string }[] = [];
  const answers: boolean[] = [];
  const restored: number[] = [];
  const opened: string[] = [];
  const builder: PageBuilder = {
    getView: () => view,
    subscribe: () => () => undefined,
    selectModel: () => undefined,
    start: (input) => {
      started.push(input);
      return true;
    },
    change: (input) => {
      changed.push(input);
      return true;
    },
    stop: () => undefined,
    resume: () => true,
    answer: (isApproved) => {
      answers.push(isApproved);
    },
    open: (id) => {
      opened.push(id);
      return Promise.resolve();
    },
    close: () => undefined,
    remove: () => Promise.resolve(),
    restore: (index) => {
      restored.push(index);
    },
    share: () => Promise.resolve({ refuse: "SHARE_REFUSED" }),
  };
  return { builder, started, changed, restored, opened, answers };
}

async function show(
  builder: PageBuilder,
  quote: QuoteView = READY,
  session?: ChatSession,
): Promise<void> {
  await act(async () => {
    root.render(
      <I18nProvider>
        <BuildScreen
          builder={builder}
          quote={quote}
          {...(session === undefined ? {} : { session })}
        />
      </I18nProvider>,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function seriousViolations(): Promise<string[]> {
  const results = await axe.run(container, {
    iframes: false,
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  return results.violations
    .filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))
    .map((violation) => violation.id);
}

const buttonNamed = (name: string): HTMLButtonElement | undefined =>
  [...container.querySelectorAll("button")].find(
    (button) => button.textContent === name || button.getAttribute("aria-label") === name,
  );

function typeInto(textarea: HTMLTextAreaElement, value: string): void {
  act(() => {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
    descriptor?.set?.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  nodeStatus.current = { phase: "ready", channels: [] };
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

describe("BuildScreen: start", () => {
  it("asks for a wallet of one's own in credit mode", async () => {
    nodeStatus.current = { unsupported: "ios" };
    await show(fakeBuilder({ recent: [], isStopping: false }).builder);
    expect(container.querySelector('[data-state="unsupported"]')).not.toBeNull();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("fills the request from an idea and starts within a budget set from the step price", async () => {
    const { builder, started } = fakeBuilder({ recent: [], isStopping: false });
    await show(builder);
    expect(container.querySelector("h1")?.textContent).toBe("Build your ideas");
    expect(container.textContent).toContain("claude-haiku-5.5 · up to");
    act(() => {
      buttonNamed("Snake game")?.click();
    });
    const textarea = container.querySelector("textarea");
    expect(textarea?.value).toContain("snake game");
    act(() => {
      buttonNamed("Build it")?.click();
    });
    expect(started).toHaveLength(1);
    expect(started[0]?.request).toContain("snake game");
    // No budget to set: the estimate comes after the plan.
    expect(container.querySelector('input[type="number"], .ant-input-number-input')).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it("does not start while the wallet is starting", async () => {
    nodeStatus.current = { phase: "starting" };
    const { builder, started } = fakeBuilder({ recent: [], isStopping: false });
    await show(builder);
    const textarea = container.querySelector("textarea");
    if (textarea !== null) typeInto(textarea, "A clock");
    act(() => {
      buttonNamed("Build it")?.click();
    });
    expect(started).toEqual([]);
    expect(container.querySelector("[data-build-note]")?.textContent).toContain(
      "wallet is starting",
    );
  });

  it("says so when no app model is sold", async () => {
    const { builder } = fakeBuilder({ recent: [], isStopping: false });
    await show(builder, { ...READY, appQuotes: [] });
    expect(container.querySelector("[data-build-note]")?.textContent).toContain("not offered");
  });

  it("lists the apps built here and opens one", async () => {
    const { builder, opened } = fakeBuilder({
      recent: [{ id: "p1", title: "Tip calculator", updatedAtMs: 0, fileCount: 2 }],
      isStopping: false,
    });
    await show(builder);
    act(() => {
      buttonNamed("Open Tip calculator")?.click();
    });
    expect(opened).toEqual(["p1"]);
    expect(buttonNamed("Delete Tip calculator")).toBeDefined();
  });
});

describe("BuildScreen: an earlier message not settled", () => {
  it("says so, starts nothing, and checks the same payment again when asked", async () => {
    let checks = 0;
    const session = {
      getState: () => ({ chatId: "c", quote: READY, messages: [], hasPending: true }),
      subscribe: () => () => undefined,
      checkAgain: () => {
        checks += 1;
        return Promise.resolve();
      },
    } as unknown as ChatSession;
    const { builder, started } = fakeBuilder({ recent: [], isStopping: false });
    await show(builder, READY, session);
    expect(container.querySelector("[data-pending]")).not.toBeNull();
    act(() => {
      buttonNamed("Snake game")?.click();
    });
    act(() => {
      buttonNamed("Build it")?.click();
    });
    expect(started).toEqual([]);
    await act(async () => {
      buttonNamed("Check again")?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(checks).toBe(1);
  });
});

describe("BuildScreen: workspace", () => {
  it("shows each paid step, the total, a sandboxed preview and the code", async () => {
    const { builder } = fakeBuilder({ recent: [], isStopping: false, project: PROJECT });
    await show(builder);
    expect(container.textContent).toContain("Plan the files");
    expect(container.textContent).toContain("Write main.js");
    expect(container.textContent).toContain("the next step continues it");
    expect(container.querySelector('[data-stop="done"]')).not.toBeNull();
    expect(container.querySelector("[data-total-paid]")?.textContent).toContain("7");
    const frame = container.querySelector("iframe");
    expect(frame?.getAttribute("src")).toBe("/preview.html");
    expect(frame?.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(await seriousViolations()).toEqual([]);
    act(() => {
      [...container.querySelectorAll("label")]
        .find((label) => label.textContent === "Code")
        ?.click();
    });
    expect(container.querySelector("pre")?.textContent).toBe("<p>Tips</p>");
    act(() => {
      buttonNamed("main.js")?.click();
    });
    expect(container.querySelector("pre")?.textContent).toBe("console.log(1);");
  });

  it("asks for a change within the run's own budget", async () => {
    const { builder, changed } = fakeBuilder({ recent: [], isStopping: false, project: PROJECT });
    await show(builder);
    const textarea = container.querySelector("textarea");
    expect(textarea).not.toBeNull();
    if (textarea !== null) typeInto(textarea, "Make it dark");
    act(() => {
      buttonNamed("Change it")?.click();
    });
    expect(changed).toEqual([{ instruction: "Make it dark" }]);
    expect(container.querySelector("[data-change-note]")?.textContent).toContain("at most");
  });

  it("shows the estimate after the plan and builds only once the user approves it", async () => {
    const waiting: SavedProject = {
      ...PROJECT,
      state: {
        ...WRITTEN,
        files: {},
        waitingFor: {
          kind: "approve",
          estimate: { files: 3, typicalShannons: 9n * CKB, maxShannons: 21n * CKB },
        },
      },
    };
    const { builder, answers } = fakeBuilder({
      recent: [],
      isStopping: false,
      project: waiting,
      offeredShannons: 21n * CKB,
    });
    await show(builder);
    const card = container.querySelector('[data-waiting="approve"]');
    expect(card?.textContent).toContain("3 files");
    act(() => {
      [...(card?.querySelectorAll("button") ?? [])]
        .find((button) => button.textContent.startsWith("Build it, up to"))
        ?.click();
    });
    expect(answers).toEqual([true]);
  });

  it("says over the preview which step is being paid and written", async () => {
    const writing: SavedProject = {
      ...PROJECT,
      state: {
        ...WRITTEN,
        steps: [
          ...WRITTEN.steps,
          { kind: "write", title: "src/App.tsx", status: "running", costShannons: 0n },
        ],
      },
    };
    const { builder } = fakeBuilder({ recent: [], isStopping: false, project: writing });
    await show(builder);
    expect(container.querySelector("[data-building]")?.textContent).toContain("Write src/App.tsx");
  });

  it("offers a stop, not a change, while a run is paying", async () => {
    const running: SavedProject = {
      ...PROJECT,
      state: WRITTEN,
    };
    const { builder } = fakeBuilder({ recent: [], isStopping: false, project: running });
    await show(builder);
    expect(buttonNamed("Stop after this step")).toBeDefined();
    expect(container.querySelector("textarea")).toBeNull();
  });

  it("says what a refused share was, and that nothing was charged", async () => {
    const { builder } = fakeBuilder({ recent: [], isStopping: false, project: PROJECT });
    await show(builder);
    await act(async () => {
      buttonNamed("Share")?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(container.querySelector("[data-share-failed]")?.textContent).toContain("SHARE_REFUSED");
  });
});

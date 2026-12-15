import { describe, expect, it } from "vitest";
import { createMemoryBuilderStore } from "#src/features/build/builder-store.ts";
import { createPageBuilder, defaultAppModel, type PageBuilder } from "#src/features/build/page-builder.ts";
import type { ChatMessage, ChatSession, ChatState } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import type { ChatQuote } from "#src/shared/api/service-client.ts";

const quoteOf = (model: string, priceShannons: bigint): ChatQuote => ({
  model,
  kind: "chat",
  priceUsdMicros: 1n,
  priceShannons,
  feeShannons: 0n,
  validUntilMs: Number.MAX_SAFE_INTEGER,
});

const CHAT = quoteOf("claude-haiku-5.5", 100n);
const AUTO = quoteOf("auto", 200n);
const APP = quoteOf("claude-haiku-5.5:app", 1000n);
const OTHER_APP = quoteOf("kimi-k3:app", 3000n);

const APP_QUOTES = [OTHER_APP, APP];
const ALL_QUOTES = [CHAT, AUTO, ...APP_QUOTES];

const READY: QuoteView = {
  kind: "ready",
  isSimulated: false,
  quotes: [CHAT, AUTO],
  model: CHAT.model,
  quote: CHAT,
  appQuotes: APP_QUOTES,
};

function fakeSession(answers: string[]) {
  const sent: { model: string; prompt: string }[] = [];
  const shownModels: string[] = [];
  let state: ChatState = { chatId: "c1", quote: READY, messages: [], hasPending: false };
  const session: ChatSession = {
    getState: () => state,
    subscribe: () => () => undefined,
    start: () => Promise.resolve(),
    selectModel(model) {
      if (state.quote.kind !== "ready") return;
      const quote = state.quote.quotes.find((listed) => listed.model === model);
      if (quote === undefined) return;
      shownModels.push(model);
      state = { ...state, quote: { ...state.quote, model, quote } };
    },
    send(prompt, options) {
      const model =
        options?.appModel ?? (state.quote.kind === "ready" ? state.quote.model : "none");
      sent.push({ model, prompt });
      const quote = ALL_QUOTES.find((listed) => listed.model === model);
      const message: ChatMessage = {
        id: `m${String(sent.length)}`,
        model,
        prompt,
        status: "done",
        answer: answers.shift() ?? "",
        isSimulated: false,
        receipt: {
          priceUsdMicros: 1n,
          priceShannons: quote?.priceShannons ?? 0n,
          feeShannons: 0n,
          paymentHash: `0x${"ab".repeat(32)}`,
          paidAtMs: 1,
        },
      };
      state = { ...state, messages: [...state.messages, message] };
      return Promise.resolve();
    },
    checkAgain: () => Promise.resolve(),
    newChat() {
      state = { ...state, chatId: "c2", messages: [] };
      return true;
    },
    openChat: () => true,
    stop: () => undefined,
  };
  return { session, sent, shownModels };
}

// Says yes to whatever the run asks, as a user approving the estimate would.
const finished = async (builder: PageBuilder): Promise<void> => {
  for (let tries = 0; tries < 200; tries += 1) {
    if (builder.getView().offeredShannons !== undefined) builder.answer(true);
    if (builder.getView().project?.state.phase === "finished") {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("the run did not finish");
};

function setup(answers: string[]) {
  const fake = fakeSession(answers);
  const store = createMemoryBuilderStore();
  const shared: string[] = [];
  let ids = 0;
  const builder = createPageBuilder({
    session: fake.session,
    store,
    check: () => Promise.resolve([]),
    share: (html) => {
      shared.push(html);
      return Promise.resolve({ ok: { url: "https://app.example/s/x", expiresAtMs: 9 } });
    },
    nowMs: () => 5,
    newId: () => `p${String((ids += 1))}`,
  });
  return { ...fake, store, builder, shared };
}

const INPUT = { request: "A counter", budgetShannons: 10_000n, stepCapShannons: 5000n };

describe("defaultAppModel", () => {
  it("keeps the model picked while it is sold, else picks a good cheap one", () => {
    expect(defaultAppModel(READY, "kimi-k3:app")).toBe("kimi-k3:app");
    expect(defaultAppModel(READY, "gone:app")).toBe("claude-haiku-5.5:app");
    expect(defaultAppModel({ kind: "loading" }, "x")).toBe("x");
  });
});

describe("page builder", () => {
  it("plans with the app model's own chat model, writes with the app model, saves the app", async () => {
    const { builder, sent, store, shownModels } = setup([
      "FILE src/App.tsx: the app",
      "--- FILE: src/App.tsx ---\n<p>1</p>\n--- END FILE ---\n--- FILE: src/styles.css ---\nbody {}\n--- END FILE ---",
    ]);
    expect(builder.start(INPUT)).toBe(true);
    await finished(builder);
    expect(sent.map((entry) => entry.model)).toEqual(["claude-haiku-5.5", "claude-haiku-5.5:app"]);
    // The chat screen gets its model back.
    expect(shownModels.at(-1)).toBe("claude-haiku-5.5");
    const { project } = builder.getView();
    expect(project?.state.stopReason).toBe("done");
    expect(project?.state.files).toMatchObject({
      "src/App.tsx": "<p>1</p>\n",
      "src/styles.css": "body {}\n",
    });
    expect(project?.state.files["src/main.tsx"]).toContain("createRoot");
    expect(project?.versions.map((version) => [version.kind, version.label])).toEqual([
      ["write", "src/App.tsx"],
    ]);
    expect(project?.state.spentShannons).toBe(CHAT.priceShannons + APP.priceShannons);
    expect((await store.load("p1"))?.state.stopReason).toBe("done");
    expect(builder.getView().recent.map((summary) => summary.id)).toEqual(["p1"]);
  });

  it("plans with Auto when the app model's own chat model is not sold", async () => {
    const { builder, sent } = setup([
      "FILE src/App.tsx: the app",
      "--- FILE: src/App.tsx ---\n<p>1</p>\n--- END FILE ---\n--- FILE: src/styles.css ---\nbody {}\n--- END FILE ---",
    ]);
    builder.selectModel("kimi-k3:app");
    expect(builder.start(INPUT)).toBe(true);
    await finished(builder);
    expect(sent.map((entry) => entry.model)).toEqual(["auto", "kimi-k3:app"]);
  });

  it("changes the open app with the model the user picked, as a new version", async () => {
    const { builder, sent } = setup([
      "FILE src/App.tsx: the app",
      "--- FILE: src/App.tsx ---\n<p>1</p>\n--- END FILE ---\n--- FILE: src/styles.css ---\nbody {}\n--- END FILE ---",
      "--- FILE: src/App.tsx ---\n<p>2</p>\n--- END FILE ---",
    ]);
    builder.start(INPUT);
    await finished(builder);
    builder.selectModel("kimi-k3:app");
    expect(builder.change({ ...INPUT, instruction: "Count by two" })).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await finished(builder);
    expect(sent.at(-1)?.model).toBe("kimi-k3:app");
    const { project } = builder.getView();
    expect(project?.versions.map((version) => version.label)).toEqual([
      "src/App.tsx",
      "Count by two",
    ]);
    builder.restore(0);
    expect(builder.getView().project?.state.files["src/App.tsx"]).toBe("<p>1</p>\n");
    expect(builder.getView().project?.versions.at(-1)).toMatchObject({
      kind: "restore",
      label: "1",
    });
  });

  it("shares the open app as one page and remembers its link", async () => {
    const { builder, shared } = setup([
      "FILE src/App.tsx: the app",
      "--- FILE: src/App.tsx ---\n<p>1</p>\n--- END FILE ---\n--- FILE: src/styles.css ---\nbody {}\n--- END FILE ---",
    ]);
    builder.start(INPUT);
    await finished(builder);
    const result = await builder.share();
    expect(result).toEqual({ ok: { url: "https://app.example/s/x", expiresAtMs: 9 } });
    // One page: App is a module of its own import map, turned into JavaScript.
    expect(shared[0]).toContain("~app/src/App.tsx");
    expect(shared[0]).toContain("react-dom@19.3.1");
    expect(shared[0]).not.toContain("payasyouask-preview");
    expect(builder.getView().project?.share?.url).toBe("https://app.example/s/x");
  });

  it("refuses a second run while one is under way", () => {
    const { builder } = setup([]);
    expect(builder.start(INPUT)).toBe(true);
    expect(builder.start(INPUT)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { askSession, createPageAgent, NOT_SENT_RETRIES } from "#src/features/agent/page-agent.ts";
import type { ChatMessage, ChatSession, ChatState } from "#src/features/chat/chat-session.ts";

const RECEIPT = {
  priceUsdMicros: 1n,
  priceShannons: 5n,
  feeShannons: 1n,
  paymentHash: `0x${"ab".repeat(32)}`,
  paidAtMs: 1,
};

/** A session whose message is not sent at first, then settles as the given outcomes say. */
function fakeSession(outcomes: ChatMessage["status"][]) {
  let state: ChatState = {
    chatId: "c1",
    quote: { kind: "loading" },
    messages: [],
    hasPending: false,
  };
  let checks = 0;
  const setStatus = (status: ChatMessage["status"]): void => {
    const first = state.messages.at(-1);
    if (first === undefined) return;
    const isDone = status === "done";
    state = {
      ...state,
      messages: [
        ...state.messages.slice(0, -1),
        {
          ...first,
          status,
          answer: isDone ? "the answer" : "",
          ...(isDone ? { receipt: RECEIPT } : {}),
        },
      ],
    };
  };
  const session: ChatSession = {
    getState: () => state,
    subscribe: () => () => undefined,
    start: () => Promise.resolve(),
    selectModel: () => undefined,
    send(prompt) {
      state = {
        ...state,
        messages: [
          ...state.messages,
          {
            id: `m${String(state.messages.length + 1)}`,
            model: "auto",
            prompt,
            status: "paying",
            answer: "",
            isSimulated: false,
          },
        ],
      };
      setStatus(outcomes.shift() ?? "not-yet");
      return Promise.resolve();
    },
    checkAgain() {
      checks += 1;
      setStatus(outcomes.shift() ?? "not-yet");
      return Promise.resolve();
    },
    newChat: () => true,
    openChat: () => true,
    stop: () => undefined,
  };
  return { session, checks: () => checks };
}

describe("askSession", () => {
  it("sends a payment that never left the wallet again once the wallet is ready", async () => {
    const { session, checks } = fakeSession(["not-yet", "done"]);
    let waits = 0;
    const answer = await askSession(
      session,
      () => session.send("hello"),
      () => {
        waits += 1;
        return Promise.resolve(true);
      },
    );
    expect(answer).toMatchObject({ status: "done", answer: "the answer", costShannons: 6n });
    expect(waits).toBe(1);
    expect(checks()).toBe(1);
  });

  it("gives up after a few tries and counts the step as not confirmed", async () => {
    const { session, checks } = fakeSession([]);
    const answer = await askSession(
      session,
      () => session.send("hello"),
      () => Promise.resolve(true),
    );
    expect(checks()).toBe(NOT_SENT_RETRIES);
    expect(answer).toMatchObject({ status: "unknown", detail: "not-yet" });
  });

  it("does not send again while the wallet stays away", async () => {
    const { session, checks } = fakeSession(["not-yet"]);
    const answer = await askSession(
      session,
      () => session.send("hello"),
      () => Promise.resolve(false),
    );
    expect(checks()).toBe(0);
    expect(answer.status).toBe("unknown");
  });

  it("asks a step again once when its payment failed and nothing was charged", async () => {
    const { session } = fakeSession(["not-paid", "done"]);
    let sends = 0;
    const answer = await askSession(
      session,
      () => {
        sends += 1;
        return session.send("hello");
      },
      () => Promise.resolve(true),
    );
    expect(sends).toBe(2);
    expect(answer.status).toBe("done");
  });

  it("never sends again a payment that may have gone out", async () => {
    const { session, checks } = fakeSession(["unknown"]);
    let waits = 0;
    await askSession(
      session,
      () => session.send("hello"),
      () => {
        waits += 1;
        return Promise.resolve(true);
      },
    );
    expect(waits).toBe(0);
    expect(checks()).toBe(0);
  });
});

describe("createPageAgent", () => {
  it("keeps a finished document, so starting a new one never loses it", async () => {
    const auto = {
      model: "auto",
      kind: "chat" as const,
      priceUsdMicros: 1n,
      priceShannons: 5n,
      feeShannons: 1n,
      validUntilMs: Number.MAX_SAFE_INTEGER,
    };
    let state: ChatState = {
      chatId: "c1",
      quote: { kind: "ready", isSimulated: true, quotes: [auto], model: "auto", quote: auto },
      messages: [],
      hasPending: false,
    };
    const session: ChatSession = {
      getState: () => state,
      subscribe: () => () => undefined,
      start: () => Promise.resolve(),
      selectModel: () => undefined,
      send(prompt) {
        const answer = prompt.includes("You plan")
          ? "1. Costs\n2. Travel"
          : prompt.includes("title on the first line")
            ? "# Spanish guide\nIntro"
            : "Section text";
        state = {
          ...state,
          messages: [
            ...state.messages,
            {
              id: `m${String(state.messages.length)}`,
              model: "auto",
              prompt,
              status: "done",
              answer,
              isSimulated: true,
              receipt: { ...RECEIPT, priceShannons: 5n, feeShannons: 1n },
            },
          ],
        };
        return Promise.resolve();
      },
      checkAgain: () => Promise.resolve(),
      newChat: () => true,
      openChat: () => true,
      stop: () => undefined,
    };
    const saved: { title: string; markdown: string; id: string }[] = [];
    const agent = createPageAgent(session, undefined, { save: (document) => saved.push(document) });
    const settle = async (): Promise<void> => {
      for (let tries = 0; tries < 50; tries += 1)
        await new Promise((resolve) => setTimeout(resolve, 0));
    };
    agent.plan({ goal: "A Spanish guide", output: "document" });
    await settle();
    expect(agent.getState()?.phase).toBe("choosing");
    agent.write(["Costs", "Travel"]);
    await settle();
    expect(agent.getState()?.stopReason).toBe("done");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.title).toBe("Spanish guide");
    expect(saved[0]?.markdown).toContain("Section text");
    agent.reset();
    expect(saved).toHaveLength(1);
  });
});

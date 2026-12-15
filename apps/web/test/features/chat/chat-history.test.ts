import { describe, expect, it } from "vitest";
import {
  CHAT_HISTORY_KEY,
  createChatHistory,
  keepChatsIn,
  MAX_SAVED_CHATS,
} from "#src/features/chat/chat-history.ts";
import type { ChatMessage, ChatState } from "#src/features/chat/chat-session.ts";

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

const PAID: ChatMessage = {
  id: "m1",
  model: "claude-haiku-5.5",
  prompt: "What is React?",
  status: "done",
  answer: "A UI library.",
  isSimulated: false,
  receipt: {
    priceUsdMicros: 1200n,
    priceShannons: 120_000_000n,
    feeShannons: 12_000_000n,
    paymentHash: `0x${"ab".repeat(32)}`,
    paidAtMs: 5,
  },
};

describe("chat history", () => {
  it("keeps the workspace and agent a chat was sent with, and lists the chat under it", () => {
    const storage = memoryStorage();
    const tagged: ChatMessage = { ...PAID, workspaceId: "ws-1", agentName: "Researcher" };
    createChatHistory(
      () => storage,
      () => 10,
    ).save("c1", [tagged]);
    const reloaded = createChatHistory(
      () => storage,
      () => 20,
    );
    expect(reloaded.load("c1")).toEqual([tagged]);
    expect(reloaded.list()[0]?.workspaceId).toBe("ws-1");
  });

  it("keeps a paid chat with its receipt across a reload", () => {
    const storage = memoryStorage();
    createChatHistory(
      () => storage,
      () => 10,
    ).save("c1", [PAID]);
    const reloaded = createChatHistory(
      () => storage,
      () => 20,
    );
    expect(reloaded.load("c1")).toEqual([PAID]);
    expect(reloaded.list()).toEqual([
      { id: "c1", title: "What is React?", updatedAtMs: 10, messageCount: 1 },
    ]);
  });

  it("remembers that an answer was cut at the length limit", () => {
    const storage = memoryStorage();
    const cut: ChatMessage = { ...PAID, isCut: true };
    createChatHistory(
      () => storage,
      () => 10,
    ).save("c1", [cut]);
    expect(
      createChatHistory(
        () => storage,
        () => 20,
      ).load("c1"),
    ).toEqual([cut]);
  });

  it("never saves a message still being paid or answered", () => {
    const storage = memoryStorage();
    const history = createChatHistory(
      () => storage,
      () => 10,
    );
    history.save("c1", [PAID, { ...PAID, id: "m2", status: "paying" }]);
    expect(history.load("c1")?.map((message) => message.id)).toEqual(["m1"]);
  });

  it("leaves app-building steps out: they carry whole projects, which the builder keeps", () => {
    const storage = memoryStorage();
    const history = createChatHistory(
      () => storage,
      () => 10,
    );
    const step: ChatMessage = { ...PAID, id: "m2", model: "claude-haiku-5.5:app" };
    history.save("c1", [PAID, step]);
    expect(history.load("c1")?.map((message) => message.id)).toEqual(["m1"]);
    history.save("c2", [step]);
    expect(history.load("c2")).toBeUndefined();
  });

  it("leaves agent steps out, and hides chats saved earlier that held nothing else", () => {
    const storage = memoryStorage();
    const history = createChatHistory(
      () => storage,
      () => 10,
    );
    const step: ChatMessage = { ...PAID, id: "m2", prompt: "[Agent] Plan: a guide\n\nWrite it" };
    history.save("c1", [PAID, step]);
    expect(history.load("c1")?.map((message) => message.id)).toEqual(["m1"]);
    history.save("c2", [step]);
    expect(history.list().map((chat) => chat.id)).toEqual(["c1"]);
  });

  it("keeps the newest chats only and reads damaged storage as empty", () => {
    const storage = memoryStorage();
    let now = 0;
    const history = createChatHistory(
      () => storage,
      () => (now += 1),
    );
    for (let index = 0; index <= MAX_SAVED_CHATS; index += 1)
      history.save(`c${String(index)}`, [PAID]);
    expect(history.list()).toHaveLength(MAX_SAVED_CHATS);
    expect(history.load("c0")).toBeUndefined();
    storage.setItem(CHAT_HISTORY_KEY, "{not json");
    expect(
      createChatHistory(
        () => storage,
        () => 0,
      ).list(),
    ).toEqual([]);
  });

  it("saves the chat on screen once its last message settles", () => {
    const storage = memoryStorage();
    const history = createChatHistory(
      () => storage,
      () => 10,
    );
    const listeners = new Set<() => void>();
    let state = {
      chatId: "c1",
      messages: [{ ...PAID, status: "answering" }],
    } as unknown as ChatState;
    keepChatsIn(history, {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    });
    const emit = (next: ChatState): void => {
      state = next;
      for (const listener of listeners) listener();
    };
    emit(state);
    expect(history.list()).toEqual([]);
    emit({ ...state, messages: [PAID] });
    expect(history.load("c1")).toEqual([PAID]);
  });
});

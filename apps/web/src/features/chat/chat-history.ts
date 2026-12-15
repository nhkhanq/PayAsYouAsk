import type { ChatMessage, ChatState, MessageStatus } from "#src/features/chat/chat-session.ts";
import type { Receipt } from "#src/shared/payments/payment.ts";
import { splitAttachments } from "#src/features/chat/attach-file.ts";
import { isAgentPrompt, shownPrompt } from "#src/shared/documents/document-prompt.ts";
import { isAppModel } from "#src/shared/api/service-client.ts";

export const CHAT_HISTORY_KEY = "payasyouask.chat-history.v1";
export const MAX_SAVED_CHATS = 30;
export const MAX_SAVED_MESSAGES = 100;
const TITLE_MAX_LENGTH = 60;

export type ChatSummary = {
  readonly id: string;
  readonly title: string;
  readonly updatedAtMs: number;
  readonly messageCount: number;
  /** The workspace its first message was sent in; absent in Personal. */
  readonly workspaceId?: string;
};

export type ChatHistory = {
  readonly list: () => readonly ChatSummary[];
  readonly load: (chatId: string) => readonly ChatMessage[] | undefined;
  readonly save: (chatId: string, messages: readonly ChatMessage[]) => void;
  readonly remove: (chatId: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
  /** For sync: every saved chat as stored, and chats written back with their own times. */
  readonly sync?: SyncedStore;
};

export type SyncedStore = {
  readonly exportItems: () => readonly {
    readonly id: string;
    readonly at: number;
    readonly data: unknown;
  }[];
  readonly importItems: (put: readonly unknown[], remove: readonly string[]) => void;
};

type SavedChat = {
  readonly id: string;
  readonly updatedAtMs: number;
  readonly messages: readonly ChatMessage[];
};

// Saved only once settled: a message still being paid or answered is recovered from its own record.
const IN_FLIGHT: ReadonlySet<MessageStatus> = new Set<MessageStatus>(["paying", "answering"]);

const STATUSES: ReadonlySet<string> = new Set<MessageStatus>([
  "paying",
  "unknown",
  "not-yet",
  "not-paid",
  "no-funds",
  "refused",
  "content-refused",
  "price-changed",
  "limit-reached",
  "answering",
  "answer-again",
  "done",
  "already-answered",
  "answer-refused",
]);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

const DIGITS = /^\d{1,30}$/;

function receiptToJson(receipt: Receipt): Record<string, string | number> {
  return {
    priceUsdMicros: String(receipt.priceUsdMicros),
    priceShannons: String(receipt.priceShannons),
    feeShannons: String(receipt.feeShannons),
    paymentHash: receipt.paymentHash,
    paidAtMs: receipt.paidAtMs,
  };
}

function readReceipt(value: unknown): Receipt | undefined {
  if (!isRecord(value)) return undefined;
  const { priceUsdMicros, priceShannons, feeShannons, paymentHash, paidAtMs } = value;
  const amounts = [priceUsdMicros, priceShannons, feeShannons];
  if (!amounts.every((amount) => typeof amount === "string" && DIGITS.test(amount))) {
    return undefined;
  }
  if (typeof paymentHash !== "string" || typeof paidAtMs !== "number") return undefined;
  return {
    priceUsdMicros: BigInt(priceUsdMicros as string),
    priceShannons: BigInt(priceShannons as string),
    feeShannons: BigInt(feeShannons as string),
    paymentHash,
    paidAtMs,
  };
}

function readMessage(value: unknown): ChatMessage | undefined {
  if (!isRecord(value)) return undefined;
  const { id, model, prompt, status, answer, isSimulated, refusal } = value;
  if (
    typeof id !== "string" ||
    typeof model !== "string" ||
    typeof prompt !== "string" ||
    typeof status !== "string" ||
    !STATUSES.has(status) ||
    typeof answer !== "string" ||
    typeof isSimulated !== "boolean"
  ) {
    return undefined;
  }
  const receipt = readReceipt(value.receipt);
  return {
    id,
    model,
    prompt,
    status: status as MessageStatus,
    answer,
    isSimulated,
    ...(receipt === undefined ? {} : { receipt }),
    ...(typeof refusal === "string" ? { refusal } : {}),
    ...(value.isCut === true ? { isCut: true as const } : {}),
    ...(typeof value.workspaceId === "string" ? { workspaceId: value.workspaceId } : {}),
    ...(typeof value.agentName === "string" ? { agentName: value.agentName } : {}),
  };
}

function readChats(raw: string | null): SavedChat[] {
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Converted to an empty history: a damaged entry is dropped, never shown half-read.
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.chats)) return [];
  const chats: SavedChat[] = [];
  for (const chat of parsed.chats as unknown[]) {
    if (!isRecord(chat) || typeof chat.id !== "string" || typeof chat.updatedAtMs !== "number") {
      continue;
    }
    if (!Array.isArray(chat.messages)) continue;
    const messages = (chat.messages as unknown[])
      .map(readMessage)
      .filter((message): message is ChatMessage => message !== undefined);
    if (messages.length > 0) chats.push({ id: chat.id, updatedAtMs: chat.updatedAtMs, messages });
  }
  return chats;
}

function toJson(chats: readonly SavedChat[]): string {
  return JSON.stringify({
    chats: chats.map((chat) => ({
      id: chat.id,
      updatedAtMs: chat.updatedAtMs,
      messages: chat.messages.map((message) => ({
        id: message.id,
        model: message.model,
        prompt: message.prompt,
        status: message.status,
        answer: message.answer,
        isSimulated: message.isSimulated,
        ...(message.receipt === undefined ? {} : { receipt: receiptToJson(message.receipt) }),
        ...(message.refusal === undefined ? {} : { refusal: message.refusal }),
        ...(message.isCut === true ? { isCut: true } : {}),
        ...(message.workspaceId === undefined ? {} : { workspaceId: message.workspaceId }),
        ...(message.agentName === undefined ? {} : { agentName: message.agentName }),
      })),
    })),
  });
}

/** A message typed in Chat: not a step an agent or the app builder paid for. */
const isChatMessage = (message: ChatMessage): boolean =>
  !isAppModel(message.model) && !isAgentPrompt(message.prompt);

export const chatTitle = (messages: readonly ChatMessage[]): string => {
  const sent = splitAttachments(shownPrompt(messages[0]?.prompt ?? ""));
  const first = (sent.text === "" ? (sent.files[0]?.name ?? "") : sent.text)
    .replaceAll(/\s+/g, " ")
    .trim();
  return first.length > TITLE_MAX_LENGTH ? `${first.slice(0, TITLE_MAX_LENGTH - 1)}…` : first;
};

export function createChatHistory(storage: () => Storage, nowMs: () => number): ChatHistory {
  const listeners = new Set<() => void>();
  let summaries: readonly ChatSummary[] | undefined;

  function read(): SavedChat[] {
    try {
      // Chats saved before agent steps were left out keep only what was typed in Chat.
      return readChats(storage().getItem(CHAT_HISTORY_KEY))
        .map((chat) => ({ ...chat, messages: chat.messages.filter(isChatMessage) }))
        .filter((chat) => chat.messages.length > 0);
    } catch {
      // Converted to an empty history: storage can be blocked, and chatting still works.
      return [];
    }
  }

  function write(chats: SavedChat[]): void {
    let kept = chats;
    for (;;) {
      try {
        storage().setItem(CHAT_HISTORY_KEY, toJson(kept));
        break;
      } catch {
        // Full or blocked storage: the oldest chat is dropped until it fits, or nothing is kept.
        if (kept.length <= 1) return;
        kept = kept.slice(0, -1);
      }
    }
    summaries = undefined;
    for (const listener of listeners) listener();
  }

  return {
    list() {
      summaries ??= read().map((chat) => {
        const workspaceId = chat.messages[0]?.workspaceId;
        return {
          id: chat.id,
          title: chatTitle(chat.messages),
          updatedAtMs: chat.updatedAtMs,
          messageCount: chat.messages.length,
          ...(workspaceId === undefined ? {} : { workspaceId }),
        };
      });
      return summaries;
    },
    load: (chatId) => read().find((chat) => chat.id === chatId)?.messages,
    save(chatId, messages) {
      // Agent and app steps belong to their own screens, which keep the document or the app;
      // an app step would also crowd out every other chat with a whole project.
      const settled = messages
        .filter((message) => !IN_FLIGHT.has(message.status) && isChatMessage(message))
        .slice(-MAX_SAVED_MESSAGES);
      if (settled.length === 0) return;
      const others = read().filter((chat) => chat.id !== chatId);
      const chat: SavedChat = { id: chatId, updatedAtMs: nowMs(), messages: settled };
      write([chat, ...others].slice(0, MAX_SAVED_CHATS));
    },
    remove(chatId) {
      write(read().filter((chat) => chat.id !== chatId));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync: {
      exportItems: () => {
        const parsed = JSON.parse(toJson(read())) as {
          chats: { id: string; updatedAtMs: number }[];
        };
        return parsed.chats.map((chat) => ({ id: chat.id, at: chat.updatedAtMs, data: chat }));
      },
      importItems(put, remove) {
        const incoming = readChats(JSON.stringify({ chats: put }));
        const gone = new Set([...remove, ...incoming.map((chat) => chat.id)]);
        const next = [...incoming, ...read().filter((chat) => !gone.has(chat.id))].sort(
          (a, b) => b.updatedAtMs - a.updatedAtMs,
        );
        write(next.slice(0, MAX_SAVED_CHATS));
      },
    },
  };
}

// Saves the chat on screen each time its messages settle, so a reload or New chat keeps it.
export function keepChatsIn(
  history: ChatHistory,
  session: { getState: () => ChatState; subscribe: (listener: () => void) => () => void },
): () => void {
  let saved: readonly ChatMessage[] | undefined;
  return session.subscribe(() => {
    const { chatId, messages } = session.getState();
    if (messages === saved || messages.length === 0) return;
    const last = messages.at(-1);
    if (last !== undefined && IN_FLIGHT.has(last.status)) return;
    saved = messages;
    history.save(chatId, messages);
  });
}

let pageHistory: ChatHistory | undefined;

export function getPageChatHistory(): ChatHistory {
  pageHistory ??= createChatHistory(() => window.localStorage, Date.now);
  return pageHistory;
}

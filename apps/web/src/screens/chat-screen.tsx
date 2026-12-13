import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import type {
  ChatMessage,
  ChatSession,
  MessageStatus,
  QuoteView,
  SpendingRefusal,
} from "#src/chat/chat-session.ts";
import { getPageChatHistory, type ChatHistory } from "#src/chat/chat-history.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/chat/spending-store.ts";
import { AUTO_MODEL, type ContentCategory } from "#src/chat/service-client.ts";
import { getPageChatSession, useChatSessionState } from "#src/chat/use-chat-session.ts";
import { classNames } from "#src/class-names.ts";
import { Composer } from "#src/components/composer.tsx";
import { Icon } from "#src/components/icon.tsx";
import { Spinner, TypingDots } from "#src/components/loader.tsx";
import { LogoMark } from "#src/components/logo.tsx";
import { Popover } from "#src/components/popover.tsx";
import { ReceiptButton } from "#src/components/receipt.tsx";
import { DocumentDownloads } from "#src/components/document-downloads.tsx";
import {
  documentPrompt,
  isDocumentPrompt,
  shownPrompt,
  splitTitle,
} from "#src/documents/document-prompt.ts";
import { documentTitleOf } from "#src/documents/markdown-blocks.ts";
import { Select } from "#src/components/select.tsx";
import { Sheet } from "#src/components/sheet.tsx";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/chat-screen.module.css";
import { SpendingLimitsSection } from "#src/screens/spending-limits.tsx";

export type ChatServices = {
  readonly session: ChatSession;
  readonly history: ChatHistory;
  readonly spending: SpendingStore;
  readonly nowMs: () => number;
};

type Tone = "paid" | "pending" | "unknown" | "refused";

const STATUS_VIEW: Readonly<Record<MessageStatus, { key: MessageKey; tone: Tone }>> = {
  paying: { key: "chat.state.paying", tone: "pending" },
  unknown: { key: "chat.state.unknown", tone: "unknown" },
  "not-yet": { key: "chat.state.notYet", tone: "unknown" },
  "not-paid": { key: "chat.state.notPaid", tone: "refused" },
  "no-funds": { key: "chat.state.noFunds", tone: "refused" },
  refused: { key: "chat.state.refused", tone: "refused" },
  "content-refused": { key: "chat.state.contentRefused", tone: "refused" },
  "price-changed": { key: "chat.state.priceChanged", tone: "refused" },
  "limit-reached": { key: "chat.limit.DAILY_LIMIT_REACHED", tone: "refused" },
  answering: { key: "chat.state.answering", tone: "paid" },
  "answer-again": { key: "chat.state.answerAgain", tone: "unknown" },
  done: { key: "chat.state.done", tone: "paid" },
  "already-answered": { key: "chat.state.alreadyAnswered", tone: "unknown" },
  "answer-refused": { key: "chat.state.answerRefused", tone: "refused" },
};

const LIMIT_KEYS: Readonly<Record<SpendingRefusal, MessageKey>> = {
  DAILY_LIMIT_REACHED: "chat.limit.DAILY_LIMIT_REACHED",
  MODEL_LIMIT_REACHED: "chat.limit.MODEL_LIMIT_REACHED",
  SPENDING_UNREADABLE: "chat.limit.SPENDING_UNREADABLE",
};

const CATEGORY_KEYS: Readonly<Record<ContentCategory, MessageKey>> = {
  sexual: "chat.category.sexual",
  hate: "chat.category.hate",
  harassment: "chat.category.harassment",
  "self-harm": "chat.category.self-harm",
  violence: "chat.category.violence",
  illicit: "chat.category.illicit",
  other: "chat.category.other",
};

const CAN_CHECK_AGAIN: ReadonlySet<MessageStatus> = new Set<MessageStatus>([
  "unknown",
  "not-yet",
  "answer-again",
]);

const IN_FLIGHT: ReadonlySet<MessageStatus> = new Set<MessageStatus>(["paying", "answering"]);

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.paid,
  pending: styles.pending,
  unknown: styles.unknown,
  refused: styles.refused,
};

const QUOTE_KEYS: Readonly<Record<Exclude<QuoteView["kind"], "ready">, MessageKey>> = {
  loading: "chat.priceLoading",
  unavailable: "chat.priceUnavailable",
  "not-configured": "chat.notConfigured",
};

const SUGGESTIONS: readonly MessageKey[] = [
  "chat.suggestion.trip",
  "chat.suggestion.explain",
  "chat.suggestion.caption",
  "chat.suggestion.email",
];

let pageChatServices: ChatServices | undefined;

function pageServices(): ChatServices {
  pageChatServices ??= {
    session: getPageChatSession(),
    history: getPageChatHistory(),
    spending: getPageSpendingStore(),
    nowMs: Date.now,
  };
  return pageChatServices;
}

function PriceChip({ quote }: { readonly quote: QuoteView }): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p
        className={classNames(styles.price, quote.kind !== "loading" && styles.priceOff)}
        data-state={quote.kind}
      >
        {quote.kind === "loading" && <Spinner size={12} />}
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  const isAuto = quote.model === AUTO_MODEL;
  return (
    <div className={styles.price} data-state="ready">
      <span className={styles.priceValue}>
        {t(isAuto ? "chat.priceAutoShort" : "chat.priceShort", {
          cents: formatUsdMicrosAsCents(quote.quote.priceUsdMicros),
        })}
      </span>
      <span className={styles.priceCompact} aria-hidden="true">
        {t("chat.priceCompact", { cents: formatUsdMicrosAsCents(quote.quote.priceUsdMicros) })}
      </span>
      <Popover label={t("chat.priceInfo")} icon="info" isIconOnly placement="up">
        <p>
          {t(isAuto ? "chat.priceAuto" : "chat.price", {
            model: quote.model,
            cents: formatUsdMicrosAsCents(quote.quote.priceUsdMicros),
            ckb: formatCkb(quote.quote.priceShannons),
            fee: formatCkb(quote.quote.feeShannons),
          })}
        </p>
        {quote.isSimulated ? <span className={styles.tag}>{t("chat.priceSimulated")}</span> : null}
      </Popover>
    </div>
  );
}

function MessageItem(props: {
  readonly message: ChatMessage;
  readonly onCheckAgain: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { message } = props;
  const view = STATUS_VIEW[message.status];
  const key = message.limit === undefined ? view.key : LIMIT_KEYS[message.limit];
  const isAlert = view.tone === "refused" || view.tone === "unknown";
  const isWorking = IN_FLIGHT.has(message.status);
  const isDocument = isDocumentPrompt(message.prompt);
  const titled = isDocument ? splitTitle(message.answer) : undefined;
  return (
    <li className={styles.message} data-state={message.status}>
      <p className={styles.mine}>
        {isDocument ? (
          <span className={styles.docTag}>
            <Icon name="file" size={12} />
            {t("chat.documentTag")}
          </span>
        ) : null}
        {shownPrompt(message.prompt)}
      </p>
      <div className={styles.reply}>
        <LogoMark size={30} mood={isWorking ? "think" : "idle"} className={styles.avatar} />
        <div className={styles.replyBody}>
          {message.answer === "" ? (
            isWorking && <TypingDots />
          ) : (
            <p className={styles.answer}>{message.answer}</p>
          )}
          {isDocument && !isWorking && message.answer !== "" ? (
            <div className={styles.docCard} data-document-card="">
              <Icon name="file" size={22} />
              <div className={styles.docCardText}>
                <p className={styles.docCardTitle}>
                  {titled?.title ?? documentTitleOf(shownPrompt(message.prompt))}
                </p>
                <p className={styles.docCardNote}>{t("chat.documentReady")}</p>
              </div>
              <DocumentDownloads
                title={titled?.title ?? documentTitleOf(shownPrompt(message.prompt))}
                markdown={titled?.body ?? message.answer}
              />
            </div>
          ) : null}
          <div className={styles.meta}>
            <div
              className={classNames(styles.status, TONE_CLASSES[view.tone])}
              role={isAlert ? "alert" : "status"}
            >
              <p data-code={message.limit}>
                {t(key, {
                  code: message.refusal ?? "",
                  model: message.model,
                  category: t(CATEGORY_KEYS[message.contentCategory ?? "other"]),
                })}
              </p>
              {CAN_CHECK_AGAIN.has(message.status) ? (
                <button type="button" className={styles.checkAgain} onClick={props.onCheckAgain}>
                  <Icon name="refresh" size={14} />
                  {t("chat.checkAgain")}
                </button>
              ) : null}
            </div>
            {message.isSimulated ? (
              <span className={styles.tag}>{t("chat.simulatedAnswer")}</span>
            ) : null}
            {message.receipt === undefined ? null : <ReceiptButton receipt={message.receipt} />}
            {isWorking || message.answer === "" || isDocument ? null : (
              <DocumentDownloads
                title={documentTitleOf(shownPrompt(message.prompt))}
                markdown={message.answer}
              />
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function Hero({ onPick }: { readonly onPick: (text: string) => void }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.hero}>
      <LogoMark size={72} mood="blink" className={styles.heroMark} />
      <p className={styles.heroTitle}>{t("chat.hero")}</p>
      <p className={styles.heroLead}>{t("chat.empty")}</p>
      <ul className={styles.suggestions} aria-label={t("chat.suggestionsLabel")}>
        {SUGGESTIONS.map((key) => (
          <li key={key}>
            <button
              type="button"
              className={styles.suggestion}
              onClick={() => {
                onPick(t(key));
              }}
            >
              <Icon name="sparkle" size={16} />
              {t(key)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ChatHistoryList(props: {
  readonly history: ChatHistory;
  readonly currentId: string;
  readonly canSwitch: boolean;
  readonly onOpen: (chatId: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { history } = props;
  const chats = useSyncExternalStore(history.subscribe, history.list, history.list);
  return (
    <div className={styles.history}>
      <h2 className={styles.historyTitle} id="chat-history-title">
        {t("chat.historyTitle")}
      </h2>
      <p className={styles.historyNote}>{t("chat.historyNote")}</p>
      {chats.length === 0 ? (
        <p className={styles.historyNote} data-state="history-empty">
          {t("chat.historyEmpty")}
        </p>
      ) : (
        <ul className={styles.historyList}>
          {chats.map((chat) => (
            <li
              key={chat.id}
              className={classNames(
                styles.historyItem,
                chat.id === props.currentId && styles.historyCurrent,
              )}
            >
              <button
                type="button"
                className={styles.historyOpen}
                disabled={!props.canSwitch}
                aria-current={chat.id === props.currentId ? "true" : undefined}
                onClick={() => {
                  props.onOpen(chat.id);
                }}
              >
                <span className={styles.historyName}>{chat.title}</span>
                <span className={styles.historyMeta}>
                  {t("chat.historyMeta", {
                    count: String(chat.messageCount),
                    date: new Date(chat.updatedAtMs).toLocaleString(),
                  })}
                </span>
              </button>
              <button
                type="button"
                className={styles.tool}
                aria-label={t("chat.historyDelete", { title: chat.title })}
                onClick={() => {
                  history.remove(chat.id);
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ChatScreen({
  services = pageServices(),
}: { readonly services?: ChatServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { session } = services;
  const state = useChatSessionState(session);
  const [prompt, setPrompt] = useState("");
  const [isDocumentMode, setIsDocumentMode] = useState(false);
  const [isLimitsOpen, setIsLimitsOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const { quote } = state;
  const canSend = quote.kind === "ready" && !state.hasPending && prompt.trim() !== "";
  const lastMessage = state.messages.at(-1);

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("chat.title"), brand: BRAND_NAME });
  }, [t]);

  useEffect(() => {
    const end = endRef.current;
    if (end !== null && "scrollIntoView" in end) end.scrollIntoView({ block: "end" });
  }, [state.messages.length, lastMessage?.answer, lastMessage?.status]);

  const send = (): void => {
    if (!canSend) return;
    setPrompt("");
    void session.send(isDocumentMode ? documentPrompt(prompt) : prompt);
  };

  return (
    <section className={styles.screen}>
      <h1 className={styles.srTitle} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.toolbarButton}
          aria-haspopup="dialog"
          data-action="chat-history"
          onClick={() => {
            setIsHistoryOpen(true);
          }}
        >
          <Icon name="chat" size={16} />
          {t("chat.history")}
        </button>
        <button
          type="button"
          className={styles.toolbarButton}
          data-action="new-chat"
          disabled={state.hasPending || state.messages.length === 0}
          title={state.hasPending ? t("chat.waitForMessage") : undefined}
          onClick={() => {
            if (session.newChat()) {
              setPrompt("");
              textareaRef.current?.focus();
            }
          }}
        >
          <Icon name="plus" size={16} />
          {t("chat.newChat")}
        </button>
      </div>
      {state.messages.length === 0 ? (
        <Hero
          onPick={(text) => {
            setPrompt(text);
            textareaRef.current?.focus();
          }}
        />
      ) : (
        <ol className={styles.thread} aria-label={t("chat.messages")}>
          {state.messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              onCheckAgain={() => void session.checkAgain()}
            />
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <div className={styles.dock}>
        <Composer
          label={t("chat.prompt")}
          placeholder={t("chat.placeholder")}
          value={prompt}
          onChange={setPrompt}
          onSubmit={send}
          canSend={canSend}
          sendLabel={t("chat.send")}
          tooLongMessage={(over) => t("composer.tooLong", { over: String(over) })}
          textareaRef={textareaRef}
        >
          {quote.kind === "ready" && quote.quotes.length > 1 ? (
            <Select
              label={t("chat.model")}
              value={quote.model}
              options={quote.quotes.map((listed) =>
                listed.model === AUTO_MODEL
                  ? {
                      value: listed.model,
                      label: t("chat.auto"),
                      hint: t("chat.autoHint", {
                        cents: formatUsdMicrosAsCents(listed.priceUsdMicros),
                      }),
                    }
                  : {
                      value: listed.model,
                      label: listed.model,
                      hint: t("chat.priceShort", {
                        cents: formatUsdMicrosAsCents(listed.priceUsdMicros),
                      }),
                    },
              )}
              onChange={(model) => {
                session.selectModel(model);
              }}
              icon="sparkle"
              placement="up"
              isCompact
            />
          ) : null}
          <button
            type="button"
            className={styles.docToggle}
            aria-pressed={isDocumentMode}
            title={t("chat.documentModeHint")}
            onClick={() => {
              setIsDocumentMode(!isDocumentMode);
            }}
          >
            <Icon name="file" size={14} />
            {t("chat.documentMode")}
          </button>
          <PriceChip quote={quote} />
          <button
            type="button"
            className={styles.tool}
            aria-label={t("limits.title")}
            aria-haspopup="dialog"
            onClick={() => {
              setIsLimitsOpen(true);
            }}
          >
            <Icon name="sliders" size={18} />
          </button>
        </Composer>
        {state.balanceShannons === undefined ? null : (
          <p className={styles.balance} data-balance="">
            <Icon name="wallet" size={14} />
            {t("chat.balance", { amount: formatCkb(state.balanceShannons) })}
          </p>
        )}
      </div>
      <Sheet
        isOpen={isHistoryOpen}
        onClose={() => {
          setIsHistoryOpen(false);
        }}
        labelledBy="chat-history-title"
      >
        <ChatHistoryList
          history={services.history}
          currentId={state.chatId}
          canSwitch={!state.hasPending}
          onOpen={(chatId) => {
            const messages = services.history.load(chatId);
            if (messages !== undefined && session.openChat(chatId, messages)) {
              setIsHistoryOpen(false);
            }
          }}
        />
      </Sheet>
      <Sheet
        isOpen={isLimitsOpen}
        onClose={() => {
          setIsLimitsOpen(false);
        }}
        labelledBy="limits-title"
      >
        <SpendingLimitsSection
          store={services.spending}
          models={quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : []}
          nowMs={services.nowMs}
          spendsKey={`${state.messages.length.toString()}:${String(state.hasPending)}`}
        />
      </Sheet>
    </section>
  );
}

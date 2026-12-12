import { formatCkb } from "@payasyouask/core";
import { useEffect, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import type {
  ChatMessage,
  ChatSession,
  MessageStatus,
  QuoteView,
  Receipt,
  SpendingRefusal,
} from "#src/chat/chat-session.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/chat/spending-store.ts";
import type { ContentCategory } from "#src/chat/service-client.ts";
import { getPageChatSession, useChatSessionState } from "#src/chat/use-chat-session.ts";
import { classNames } from "#src/class-names.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/chat-screen.module.css";
import { SpendingLimitsSection } from "#src/screens/spending-limits.tsx";

export type ChatServices = {
  readonly session: ChatSession;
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

let pageChatServices: ChatServices | undefined;

function pageServices(): ChatServices {
  pageChatServices ??= {
    session: getPageChatSession(),
    spending: getPageSpendingStore(),
    nowMs: Date.now,
  };
  return pageChatServices;
}

function PriceLine({ quote }: { readonly quote: QuoteView }): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p className={styles.price} data-state={quote.kind}>
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  return (
    <p className={styles.price} data-state="ready">
      {t("chat.price", {
        model: quote.model,
        cents: quote.quote.priceUsdCents.toString(),
        ckb: formatCkb(quote.quote.priceShannons),
        fee: formatCkb(quote.quote.feeShannons),
      })}
      {quote.isSimulated ? <span className={styles.tag}>{t("chat.priceSimulated")}</span> : null}
    </p>
  );
}

function ReceiptLine({ receipt }: { readonly receipt: Receipt }): JSX.Element {
  const { t } = useI18n();
  return (
    <p className={styles.receipt} data-receipt="">
      {t("chat.receipt", {
        cents: receipt.priceUsdCents.toString(),
        ckb: formatCkb(receipt.priceShannons),
        fee: formatCkb(receipt.feeShannons),
        hash: receipt.paymentHash,
        time: new Date(receipt.paidAtMs).toLocaleString(),
      })}
    </p>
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
  return (
    <li className={styles.message} data-state={message.status}>
      <p className={styles.prompt}>{message.prompt}</p>
      {message.answer === "" ? null : <p className={styles.answer}>{message.answer}</p>}
      {message.isSimulated ? <span className={styles.tag}>{t("chat.simulatedAnswer")}</span> : null}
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
          <button type="button" className={styles.secondary} onClick={props.onCheckAgain}>
            {t("chat.checkAgain")}
          </button>
        ) : null}
      </div>
      {message.receipt === undefined ? null : <ReceiptLine receipt={message.receipt} />}
    </li>
  );
}

export function ChatScreen({
  services = pageServices(),
}: { readonly services?: ChatServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { session } = services;
  const state = useChatSessionState(session);
  const [prompt, setPrompt] = useState("");
  const { quote } = state;
  const canSend = quote.kind === "ready" && !state.hasPending && prompt.trim() !== "";

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("chat.title"), brand: BRAND_NAME });
  }, [t]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!canSend) return;
    setPrompt("");
    void session.send(prompt);
  };

  return (
    <section className={styles.screen}>
      <h1 className={styles.title} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      <p className={styles.lead}>{t("chat.empty")}</p>
      {state.balanceShannons === undefined ? null : (
        <p className={styles.balance} data-balance="">
          {t("chat.balance", { amount: formatCkb(state.balanceShannons) })}
        </p>
      )}
      <ol className={styles.messages} aria-label={t("chat.messages")}>
        {state.messages.map((message) => (
          <MessageItem
            key={message.id}
            message={message}
            onCheckAgain={() => void session.checkAgain()}
          />
        ))}
      </ol>
      <form className={styles.form} onSubmit={onSubmit}>
        {quote.kind === "ready" && quote.quotes.length > 1 ? (
          <label className={styles.field}>
            <span className={styles.label}>{t("chat.model")}</span>
            <select
              className={styles.input}
              value={quote.model}
              onChange={(event) => {
                session.selectModel(event.target.value);
              }}
            >
              {quote.quotes.map((listed) => (
                <option key={listed.model} value={listed.model}>
                  {listed.model}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={styles.field}>
          <span className={styles.label}>{t("chat.prompt")}</span>
          <textarea
            className={styles.input}
            name="prompt"
            rows={3}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
            }}
          />
        </label>
        <PriceLine quote={quote} />
        <button type="submit" className={styles.button} disabled={!canSend}>
          {t("chat.send")}
        </button>
      </form>
      <SpendingLimitsSection
        store={services.spending}
        models={quote.kind === "ready" ? quote.quotes.map((listed) => listed.model) : []}
        nowMs={services.nowMs}
        spendsKey={`${state.messages.length.toString()}:${String(state.hasPending)}`}
      />
    </section>
  );
}

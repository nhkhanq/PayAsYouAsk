import { Bubble, Prompts, Sender, Welcome } from "@ant-design/x";
import {
  formatCkb,
  formatUsdMicrosAsCents,
  isPromptWithinCap,
  PROMPT_MAX_BYTES,
  promptByteLength,
} from "@payasyouask/core";
import { Button, Card, Dropdown, Select, Tag } from "antd";
import type { GetRef, MenuProps } from "antd";
import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import {
  documentQuoteOf,
  type ChatMessage,
  type ChatSession,
  type MessageStatus,
  type QuoteView,
  type SpendingRefusal,
} from "#src/chat/chat-session.ts";
import {
  ATTACH_ACCEPT,
  ATTACH_MAX_BYTES,
  attachRefusalOf,
  splitAttachments,
  withAttachedFile,
  type AttachedFile,
  type AttachRefusal,
} from "#src/chat/attach-file.ts";
import { getPageChatHistory, type ChatHistory } from "#src/chat/chat-history.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/chat/spending-store.ts";
import { AUTO_MODEL, type ContentCategory } from "#src/chat/service-client.ts";
import { getPageChatSession, useChatSessionState } from "#src/chat/use-chat-session.ts";
import { classNames } from "#src/class-names.ts";
import { Icon } from "#src/components/icon.tsx";
import { Spinner, TypingDots } from "#src/components/loader.tsx";
import { LogoMark } from "#src/components/logo.tsx";
import { Popover } from "#src/components/popover.tsx";
import { ReceiptButton } from "#src/components/receipt.tsx";
import { DocumentDownloads } from "#src/components/document-downloads.tsx";
import { MarkdownView } from "#src/components/markdown-view.tsx";
import { PromptLabel, SENDER_COMPONENTS, submitTypeOf } from "#src/components/prompt-input.tsx";
import {
  documentPrompt,
  isAgentPrompt,
  isDocumentPrompt,
  shownPrompt,
  splitTitle,
} from "#src/documents/document-prompt.ts";
import { documentTitleOf } from "#src/documents/markdown-blocks.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { routeHref } from "#src/routes.ts";
import styles from "#src/screens/chat-screen.module.css";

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

function PriceChip({
  quote,
  isDocument = false,
}: {
  readonly quote: QuoteView;
  readonly isDocument?: boolean;
}): JSX.Element {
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
  const document = isDocument ? documentQuoteOf(quote) : undefined;
  const shown = document ?? quote.quote;
  const cents = formatUsdMicrosAsCents(shown.priceUsdMicros);
  const short = (): string => {
    if (document !== undefined) {
      return t(isAuto ? "chat.priceAutoDocumentShort" : "chat.priceDocumentShort", { cents });
    }
    return t(isAuto ? "chat.priceAutoShort" : "chat.priceShort", { cents });
  };
  const details = {
    model: quote.model,
    cents,
    ckb: formatCkb(shown.priceShannons),
    fee: formatCkb(shown.feeShannons),
  };
  return (
    <div
      className={styles.price}
      data-state="ready"
      data-document={document === undefined ? undefined : ""}
    >
      <span className={styles.priceValue}>{short()}</span>
      <span className={styles.priceCompact} aria-hidden="true">
        {t("chat.priceCompact", { cents })}
      </span>
      <Popover label={t("chat.priceInfo")} icon="info" isIconOnly placement="up">
        <p>{t(isAuto ? "chat.priceAuto" : "chat.price", details)}</p>
        {document === undefined ? null : <p>{t("chat.priceDocument", details)}</p>}
        {quote.isSimulated ? <span className={styles.tag}>{t("chat.priceSimulated")}</span> : null}
      </Popover>
    </div>
  );
}

function CopyButton({ text }: { readonly text: string }): JSX.Element {
  const { t } = useI18n();
  const [isCopied, setIsCopied] = useState(false);
  const label = t(isCopied ? "api.copied" : "chat.copy");
  return (
    <Button
      type="text"
      size="small"
      aria-label={label}
      title={label}
      icon={<Icon name={isCopied ? "check" : "copy"} size={16} />}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setIsCopied(true);
          setTimeout(() => {
            setIsCopied(false);
          }, 1500);
        });
      }}
    />
  );
}

function PromptTags({ prompt }: { readonly prompt: string }): JSX.Element {
  const { t } = useI18n();
  const attached = splitAttachments(shownPrompt(prompt));
  return (
    <>
      {isDocumentPrompt(prompt) ? (
        <Tag className={classNames(styles.bubbleTag)} icon={<Icon name="file" size={12} />}>
          {t("chat.documentTag")}
        </Tag>
      ) : null}
      {isAgentPrompt(prompt) ? (
        <Tag className={classNames(styles.bubbleTag)} icon={<Icon name="bolt" size={12} />}>
          {t("chat.agentTag")}
        </Tag>
      ) : null}
      {attached.text}
      {attached.files.length === 0 ? null : (
        <span className={styles.bubbleFiles}>
          {attached.files.map((file) => (
            <FileChip key={file.name} file={file} />
          ))}
        </span>
      )}
    </>
  );
}

/** An attached file as a chip: its name and size; removable while still in the composer. */
function FileChip(props: {
  readonly file: AttachedFile;
  readonly onRemove?: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { file, onRemove } = props;
  const size =
    file.bytes < 1024 ? `${String(file.bytes)} B` : `${(file.bytes / 1024).toFixed(1)} KB`;
  return (
    <span className={styles.fileChip} data-file-chip="">
      <Icon name="file" size={16} />
      <span className={styles.fileName}>{file.name}</span>
      <span className={styles.fileSize}>{size}</span>
      {onRemove === undefined ? null : (
        <button
          type="button"
          className={styles.fileRemove}
          aria-label={t("chat.removeFile", { name: file.name })}
          onClick={onRemove}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}

function MessageItem(props: {
  readonly message: ChatMessage;
  readonly onCheckAgain: () => void;
  /** Sends the same prompt as a new message, once a limit that stopped it was raised. */
  readonly onSendAgain?: () => void;
  /** What sending it again costs at most, price and fee; undefined while no price shows. */
  readonly priceShannons?: bigint | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { message } = props;
  const view = STATUS_VIEW[message.status];
  const key = message.limit === undefined ? view.key : LIMIT_KEYS[message.limit];
  const isAlert = view.tone === "refused" || view.tone === "unknown";
  const isWorking = IN_FLIGHT.has(message.status);
  const isDocument = isDocumentPrompt(message.prompt);
  const titled = isDocument ? splitTitle(message.answer) : undefined;
  const title =
    titled?.title ?? documentTitleOf(splitAttachments(shownPrompt(message.prompt)).text);
  const hasAnswer = !isWorking && message.answer !== "";
  return (
    <li className={styles.turn} data-state={message.status}>
      <Bubble
        placement="end"
        variant="filled"
        shape="corner"
        className={classNames(styles.userBubble)}
        content={message.prompt}
        contentRender={(prompt: string) => <PromptTags prompt={prompt} />}
      />
      <Bubble
        placement="start"
        variant="borderless"
        className={classNames(styles.aiBubble)}
        avatar={<LogoMark size={30} mood={isWorking ? "think" : "idle"} />}
        loading={isWorking && message.answer === ""}
        loadingRender={() => <TypingDots />}
        content={message.answer}
        contentRender={(answer: string) =>
          answer === "" ? null : <MarkdownView className={styles.answer} markdown={answer} />
        }
        footer={
          <div className={styles.replyFoot}>
            {message.isCut === true && hasAnswer ? (
              <p className={styles.cut} data-cut="">
                <Icon name="info" size={14} />
                <span>
                  {t("chat.cut")} <a href={routeHref("agent")}>{t("chat.cutAgent")}</a>
                </span>
              </p>
            ) : null}
            {isDocument && hasAnswer ? (
              <Card size="small" className={classNames(styles.docCard)} data-document-card="">
                <div className={styles.docCardRow}>
                  <Icon name="file" size={22} />
                  <div className={styles.docCardText}>
                    <p className={styles.docCardTitle}>{title}</p>
                    <p className={styles.docCardNote}>{t("chat.documentReady")}</p>
                  </div>
                  <DocumentDownloads title={title} markdown={titled?.body ?? message.answer} />
                </div>
              </Card>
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
                  <Button
                    size="small"
                    shape="round"
                    icon={<Icon name="refresh" size={14} />}
                    onClick={props.onCheckAgain}
                  >
                    {t("chat.checkAgain")}
                  </Button>
                ) : null}
                {message.status === "limit-reached" ? (
                  <div className={styles.limitActions} data-limit-actions="">
                    {props.priceShannons === undefined ? null : (
                      <span>{t("chat.limitPrice", { price: formatCkb(props.priceShannons) })}</span>
                    )}
                    <Button size="small" shape="round" href={routeHref("wallet")}>
                      {t("chat.raiseLimit")}
                    </Button>
                    {props.onSendAgain === undefined ? null : (
                      <Button
                        size="small"
                        shape="round"
                        icon={<Icon name="refresh" size={14} />}
                        onClick={props.onSendAgain}
                      >
                        {t("chat.sendAgain")}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
              {message.isSimulated ? (
                <span className={styles.tag}>{t("chat.simulatedAnswer")}</span>
              ) : null}
              {hasAnswer ? <CopyButton text={message.answer} /> : null}
              {message.receipt === undefined ? null : <ReceiptButton receipt={message.receipt} />}
            </div>
          </div>
        }
      />
    </li>
  );
}

function Hero({ onPick }: { readonly onPick: (text: string) => void }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.welcome}>
      <Welcome
        variant="borderless"
        className={classNames(styles.welcomeCard)}
        icon={<LogoMark size={56} mood="blink" />}
        title={t("chat.hero")}
        description={t("chat.empty")}
      />
      <Prompts
        wrap
        className={classNames(styles.prompts)}
        aria-label={t("chat.suggestionsLabel")}
        items={SUGGESTIONS.map((key) => ({
          key,
          label: t(key),
        }))}
        onItemClick={({ data }) => {
          onPick(t(data.key as MessageKey));
        }}
      />
    </div>
  );
}

function ModelSelect({
  quote,
  onChange,
}: {
  readonly quote: Extract<QuoteView, { kind: "ready" }>;
  readonly onChange: (model: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <Select
      variant="borderless"
      size="small"
      className={classNames(styles.model)}
      aria-label={t("chat.model")}
      value={quote.model}
      popupMatchSelectWidth={false}
      suffix={<Icon name="chevron" size={14} />}
      options={quote.quotes.map((listed) => ({
        value: listed.model,
        label: listed.model === AUTO_MODEL ? t("chat.auto") : listed.model,
        hint:
          listed.model === AUTO_MODEL
            ? t("chat.autoHint", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })
            : t("chat.priceShort", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) }),
      }))}
      optionRender={(option) => (
        <span className={styles.modelOption}>
          <span>{option.data.label}</span>
          <small>{option.data.hint}</small>
        </span>
      )}
      onChange={onChange}
    />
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
  const senderRef = useRef<GetRef<typeof Sender>>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<
    readonly { readonly name: string; readonly content: string }[]
  >([]);
  const [attachRefusal, setAttachRefusal] = useState<AttachRefusal | "ATTACH_UNREADABLE">();
  const attach = (file: File | undefined): void => {
    if (file === undefined) return;
    const refusal = attachRefusalOf(file);
    setAttachRefusal(refusal);
    if (refusal !== undefined) return;
    file.text().then(
      (content) => {
        setFiles((current) => [
          ...current.filter((listed) => listed.name !== file.name),
          { name: file.name, content },
        ]);
        senderRef.current?.focus();
      },
      () => {
        setAttachRefusal("ATTACH_UNREADABLE");
      },
    );
  };
  const endRef = useRef<HTMLDivElement>(null);
  const { quote } = state;
  // The files go into the message only when it is sent; the composer shows them as chips.
  const outgoing = files.reduce(
    (text, file) => withAttachedFile(text, file.name, file.content),
    prompt,
  );
  const isTooLong = !isPromptWithinCap(outgoing);
  const canSend =
    quote.kind === "ready" && !state.hasPending && outgoing.trim() !== "" && !isTooLong;
  const lastMessage = state.messages.at(-1);
  // A message a limit stopped says what it costs, so the user knows how far to raise the limit.
  const priceOf = (model: string): bigint | undefined => {
    if (quote.kind !== "ready") return undefined;
    const listed = [...quote.quotes, ...(quote.documentQuotes ?? [])].find(
      (entry) => entry.model === model,
    );
    return listed === undefined ? undefined : listed.priceShannons + listed.feeShannons;
  };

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
    setFiles([]);
    setAttachRefusal(undefined);
    if (!isDocumentMode) {
      void session.send(outgoing);
      return;
    }
    const isLong = documentQuoteOf(quote) !== undefined;
    void session.send(documentPrompt(outgoing, isLong), { isDocument: true });
  };

  const tools: MenuProps["items"] = [
    {
      key: "attach",
      icon: <Icon name="upload" size={18} />,
      label: (
        <span className={styles.toolLabel}>
          <strong>{t("chat.attach")}</strong>
          <small>{t("chat.attachHint", { size: String(PROMPT_MAX_BYTES / 1024) })}</small>
        </span>
      ),
      onClick: () => {
        fileRef.current?.click();
      },
    },
    {
      key: "document",
      icon: <Icon name="file" size={18} />,
      label: (
        <span className={styles.toolLabel}>
          <strong>{t("chat.documentMode")}</strong>
          <small>{t("chat.documentModeHint")}</small>
        </span>
      ),
      className: classNames(isDocumentMode && styles.toolOn),
      onClick: () => {
        setIsDocumentMode(!isDocumentMode);
      },
    },
  ];

  return (
    <section className={styles.screen}>
      <h1 className={styles.srTitle} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      {state.messages.length === 0 ? (
        <Hero
          onPick={(text) => {
            setPrompt(text);
            senderRef.current?.focus();
          }}
        />
      ) : (
        <ol className={styles.turns} aria-label={t("chat.messages")}>
          {state.messages.map((message) => (
            <MessageItem
              key={message.id}
              message={message}
              onCheckAgain={() => void session.checkAgain()}
              {...(message.status === "limit-reached"
                ? {
                    priceShannons: priceOf(message.model),
                    onSendAgain: () => {
                      if (!state.hasPending) void session.send(message.prompt);
                    },
                  }
                : {})}
            />
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <div className={styles.dock}>
        {files.length === 0 ? null : (
          <ul className={styles.attachments} aria-label={t("chat.attachedFiles")}>
            {files.map((file) => (
              <li key={file.name}>
                <FileChip
                  file={{ name: file.name, bytes: promptByteLength(file.content) }}
                  onRemove={() => {
                    setFiles((current) => current.filter((listed) => listed.name !== file.name));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        <PromptLabel
          value={{
            label: t("chat.prompt"),
            ...(isTooLong ? { describedBy: "composer-too-long" } : {}),
          }}
        >
          <Sender
            ref={senderRef}
            className={classNames(styles.sender)}
            components={SENDER_COMPONENTS}
            value={prompt}
            placeholder={t("chat.placeholder")}
            submitType={submitTypeOf()}
            autoSize={{ minRows: 1, maxRows: 8 }}
            onChange={setPrompt}
            onSubmit={send}
            suffix={false}
            footer={(_, { components }) => (
              <div className={styles.senderFoot}>
                <div className={styles.senderTools}>
                  <Dropdown menu={{ items: tools }} trigger={["click"]} placement="topLeft">
                    <Button
                      shape="circle"
                      aria-label={t("chat.tools")}
                      icon={<Icon name="plus" size={18} />}
                    />
                  </Dropdown>
                  {quote.kind === "ready" && quote.quotes.length > 1 ? (
                    <ModelSelect
                      quote={quote}
                      onChange={(model) => {
                        session.selectModel(model);
                      }}
                    />
                  ) : null}
                  <PriceChip quote={quote} isDocument={isDocumentMode} />
                  {isDocumentMode ? (
                    <Tag
                      closable
                      color="cyan"
                      icon={<Icon name="file" size={12} />}
                      className={classNames(styles.docChip)}
                      closeIcon={
                        <span role="img" aria-label={t("chat.documentModeOff")}>
                          <Icon name="close" size={12} />
                        </span>
                      }
                      onClose={() => {
                        setIsDocumentMode(false);
                      }}
                    >
                      {t("chat.documentMode")}
                    </Tag>
                  ) : null}
                </div>
                <components.SendButton
                  aria-label={t("chat.send")}
                  data-action="send"
                  disabled={!canSend}
                  icon={<Icon name="send" size={18} />}
                />
              </div>
            )}
          />
        </PromptLabel>
        <input
          ref={fileRef}
          type="file"
          accept={ATTACH_ACCEPT}
          hidden
          data-action="attach-file"
          onChange={(event) => {
            attach(event.target.files?.[0]);
            // The same file can be picked again after an edit.
            event.target.value = "";
          }}
        />
        {attachRefusal === undefined ? null : (
          <p className={styles.tooLong} role="status" data-attach-refused={attachRefusal}>
            {t(`chat.${attachRefusal}`, { size: String(ATTACH_MAX_BYTES / 1024) })}
          </p>
        )}
        {isTooLong ? (
          <p id="composer-too-long" className={styles.tooLong} role="status">
            {t("composer.tooLong", {
              over: String(promptByteLength(outgoing) - PROMPT_MAX_BYTES),
            })}
          </p>
        ) : null}
        {state.balanceShannons === undefined ? null : (
          <p className={styles.balance} data-balance="">
            <Icon name="wallet" size={14} />
            {t("chat.balance", { amount: formatCkb(state.balanceShannons) })}
          </p>
        )}
      </div>
    </section>
  );
}

import { Bubble } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import { Button, Card } from "antd";
import { type JSX, useState } from "react";
import type { ChatMessage, MessageStatus } from "#src/features/chat/chat-session.ts";
import type { SpendingRefusal } from "#src/shared/payments/payment.ts";
import { splitAttachments } from "#src/features/chat/attach-file.ts";
import type { ContentCategory } from "#src/shared/api/service-client.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { TypingDots } from "#src/shared/ui/loader.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { ReceiptButton } from "#src/shared/ui/receipt.tsx";
import { DocumentDownloads } from "#src/shared/ui/document-downloads.tsx";
import { MarkdownView } from "#src/shared/ui/markdown-view.tsx";
import {
  isDocumentPrompt,
  shownPrompt,
  splitTitle,
} from "#src/shared/documents/document-prompt.ts";
import { documentTitleOf } from "#src/shared/documents/markdown-blocks.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { routeHref } from "#src/shared/routes.ts";
import composer from "#src/shared/ui/composer.module.css";
import styles from "#src/features/chat/ui/chat-screen.module.css";
import type { Workspace } from "#src/features/workspaces/workspace.ts";
import { PromptTags } from "#src/features/chat/ui/composer-controls.tsx";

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
  WORKSPACE_BUDGET_REACHED: "chat.limit.WORKSPACE_BUDGET_REACHED",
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
  paid: composer.paid,
  pending: composer.pending,
  unknown: composer.unknown,
  refused: composer.refused,
};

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

export function MessageItem(props: {
  readonly message: ChatMessage;
  readonly onCheckAgain: () => void;
  /** Sends the same prompt as a new message, once a limit that stopped it was raised. */
  readonly onSendAgain?: () => void;
  /** What sending it again costs at most, price and fee; undefined while no price shows. */
  readonly priceShannons?: bigint | undefined;
  /** The workspace it was sent in, when that is not Personal and still exists. */
  readonly workspace?: Workspace | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { message, workspace } = props;
  const isBudget = message.limit === "WORKSPACE_BUDGET_REACHED";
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
        contentRender={(prompt: string) => <PromptTags prompt={prompt} workspace={workspace} />}
      />
      <Bubble
        placement="start"
        variant="borderless"
        className={classNames(styles.aiBubble)}
        avatar={<LogoMark size={30} mood={isWorking ? "think" : "idle"} />}
        {...(message.agentName === undefined
          ? {}
          : {
              header: (
                <span className={styles.agentName} data-agent-name={message.agentName}>
                  {message.agentName}
                </span>
              ),
            })}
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
            {workspace?.isFinance === true && hasAnswer ? (
              <p className={styles.notAdvice} data-not-advice="">
                <Icon name="info" size={14} />
                {t("chat.notAdvice")}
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
                className={classNames(composer.status, TONE_CLASSES[view.tone])}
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
                    <Button
                      size="small"
                      shape="round"
                      href={routeHref(isBudget ? "workspace" : "wallet")}
                    >
                      {t(isBudget ? "chat.raiseBudget" : "chat.raiseLimit")}
                    </Button>
                    {props.onSendAgain === undefined ? null : (
                      <Button
                        size="small"
                        shape="round"
                        icon={<Icon name="refresh" size={14} />}
                        onClick={props.onSendAgain}
                      >
                        {t(isBudget ? "chat.sendOnce" : "chat.sendAgain")}
                      </Button>
                    )}
                  </div>
                ) : null}
              </div>
              {message.isSimulated ? (
                <span className={composer.tag}>{t("chat.simulatedAnswer")}</span>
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

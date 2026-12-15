import { Bubble, Prompts, Sender, Welcome } from "@ant-design/x";
import {
  formatCkb,
  formatUsdMicrosAsCents,
  isPromptWithinCap,
  PROMPT_MAX_BYTES,
  promptByteLength,
} from "@payasyouask/core";
import { App as AntApp, Button, Card, Dropdown, Select, Tag } from "antd";
import type { GetRef, MenuProps } from "antd";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JSX, KeyboardEvent } from "react";
import type { ChatMessage, ChatSession, MessageStatus } from "#src/features/chat/chat-session.ts";
import { documentQuoteOf, type QuoteView } from "#src/shared/api/quote-view.ts";
import type { SpendingRefusal } from "#src/shared/payments/payment.ts";
import {
  ATTACH_ACCEPT,
  ATTACH_MAX_BYTES,
  attachRefusalOf,
  splitAttachments,
  withAttachedFile,
  type AttachedFile,
  type AttachRefusal,
} from "#src/features/chat/attach-file.ts";
import { getPageChatHistory, type ChatHistory } from "#src/features/chat/chat-history.ts";
import { getPageSpendingStore, type SpendingStore } from "#src/shared/spending/spending-store.ts";
import { AUTO_MODEL, type ContentCategory } from "#src/shared/api/service-client.ts";
import { getPageChatSession, useChatSessionState } from "#src/features/chat/use-chat-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { Spinner, TypingDots } from "#src/shared/ui/loader.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { Popover } from "#src/shared/ui/popover.tsx";
import { ReceiptButton } from "#src/shared/ui/receipt.tsx";
import { DocumentDownloads } from "#src/shared/ui/document-downloads.tsx";
import { MarkdownView } from "#src/shared/ui/markdown-view.tsx";
import { PromptLabel, SENDER_COMPONENTS, submitTypeOf } from "#src/shared/ui/prompt-input.tsx";
import {
  documentPrompt,
  isAgentPrompt,
  isDocumentPrompt,
  shownPrompt,
  splitTitle,
} from "#src/shared/documents/document-prompt.ts";
import { documentTitleOf } from "#src/shared/documents/markdown-blocks.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { routeHref } from "#src/shared/routing/routes.ts";
import composer from "#src/shared/ui/composer.module.css";
import styles from "#src/features/chat/ui/chat-screen.module.css";
import { MentionList, mentionOptions, withMention } from "#src/features/chat/ui/mention-list.tsx";
import { ToolDialog, TOOL_KEYS } from "#src/features/tools/ui/tool-dialog.tsx";
import { getPageToolRunner, useToolQuotes } from "#src/features/tools/page-tools.ts";
import { withdrawalOf } from "#src/features/redeem/redeem-setup.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import {
  research,
  type ResearchSkill,
  type ResearchStep,
} from "#src/features/tools/auto-research.ts";
import type { ToolName, ToolQuote } from "#src/features/tools/tool-client.ts";
import { isToolBusy, type ToolRunner, type ToolRunState } from "#src/features/tools/tool-run.ts";
import { handOff } from "#src/features/workspaces/handoff.ts";
import { useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { SKILL_KEYS } from "#src/features/workspaces/skill-keys.ts";
import { pageSwitchPorts, switchWorkspace } from "#src/features/workspaces/switch-workspace.ts";
import {
  isPersonal,
  mentionedAgent,
  PERSONAL_ID,
  skillsOf,
  workspaceContext,
  type Workspace,
  type WorkspaceAgent,
} from "#src/features/workspaces/workspace.ts";

export type ChatServices = {
  readonly session: ChatSession;
  readonly history: ChatHistory;
  readonly spending: SpendingStore;
  readonly nowMs: () => number;
  /** The paid web tools; left out, the composer offers none. */
  readonly tools?: ToolRunner;
};

const IDLE_TOOL: ToolRunState = { status: "idle" };
const noToolSubscribe = (): (() => void) => () => undefined;

const MENU_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>(["web-search", "summarize-page"]);

function useToolState(runner: ToolRunner | undefined): ToolRunState {
  const read = (): ToolRunState => runner?.getState() ?? IDLE_TOOL;
  return useSyncExternalStore(runner?.subscribe ?? noToolSubscribe, read, read);
}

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

const QUOTE_KEYS: Readonly<Record<Exclude<QuoteView["kind"], "ready">, MessageKey>> = {
  loading: "chat.priceLoading",
  unavailable: "chat.priceUnavailable",
  "not-configured": "chat.notConfigured",
};

const OPENS_HINTS: Readonly<Record<NonNullable<WorkspaceAgent["opens"]>, MessageKey>> = {
  chat: "workspace.opens.chat",
  build: "workspace.opens.build",
  images: "workspace.opens.images",
  agent: "workspace.opens.agent",
};

const SUGGESTIONS: readonly MessageKey[] = [
  "chat.suggestion.trip",
  "chat.suggestion.explain",
  "chat.suggestion.caption",
  "chat.suggestion.email",
];

const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

let pageChatServices: ChatServices | undefined;

function pageServices(): ChatServices {
  pageChatServices ??= {
    session: getPageChatSession(),
    history: getPageChatHistory(),
    spending: getPageSpendingStore(),
    nowMs: Date.now,
    tools: getPageToolRunner(),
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
        className={classNames(composer.price, quote.kind !== "loading" && composer.priceOff)}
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
      className={composer.price}
      data-state="ready"
      data-document={document === undefined ? undefined : ""}
    >
      <span className={composer.priceValue}>{short()}</span>
      <span className={composer.priceCompact} aria-hidden="true">
        {t("chat.priceCompact", { cents })}
      </span>
      <Popover label={t("chat.priceInfo")} icon="info" isIconOnly placement="up">
        <p>{t(isAuto ? "chat.priceAuto" : "chat.price", details)}</p>
        {document === undefined ? null : <p>{t("chat.priceDocument", details)}</p>}
        {quote.isSimulated ? (
          <span className={composer.tag}>{t("chat.priceSimulated")}</span>
        ) : null}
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

function PromptTags({
  prompt,
  workspace,
}: {
  readonly prompt: string;
  readonly workspace: Workspace | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const attached = splitAttachments(shownPrompt(prompt));
  return (
    <>
      {workspace === undefined ? null : (
        <Tag className={classNames(styles.bubbleTag)} data-workspace-tag={workspace.id}>
          {workspace.name}
        </Tag>
      )}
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

function useOpenWorkspace(): (id: string) => void {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  return (id) => {
    if (!switchWorkspace(pageSwitchPorts(), id)) void message.warning(t("workspace.busy"));
  };
}

function ModeSelect({
  opened,
  own,
}: {
  readonly opened: Workspace;
  readonly own: readonly Workspace[];
}): JSX.Element | null {
  const { t } = useI18n();
  const open = useOpenWorkspace();
  if (own.length === 0) return null;
  return (
    <Select
      variant="borderless"
      size="small"
      className={classNames(styles.mode)}
      aria-label={t("chat.mode")}
      data-action="chat-mode"
      value={opened.id}
      popupMatchSelectWidth={false}
      suffix={<Icon name="chevron" size={14} />}
      options={[
        {
          value: PERSONAL_ID,
          label: (
            <span className={styles.modeOption}>
              <Icon name="chat" size={14} />
              {t("chat.modeGeneral")}
            </span>
          ),
        },
        ...own.map((workspace) => ({
          value: workspace.id,
          label: <span className={styles.modeOption}>{workspace.name}</span>,
        })),
      ]}
      onChange={(id: string) => {
        if (id !== opened.id) open(id);
      }}
    />
  );
}

function HeroModes({ own }: { readonly own: readonly Workspace[] }): JSX.Element | null {
  const { t } = useI18n();
  const open = useOpenWorkspace();
  if (own.length === 0) return null;
  return (
    <div className={styles.heroModes} data-hero-modes="">
      <span className={styles.heroModesLabel}>{t("chat.yourModes")}</span>
      <ul className={styles.heroModeList}>
        {own.map((workspace) => (
          <li key={workspace.id}>
            <Button
              shape="round"
              className={classNames(styles.heroMode)}
              data-mode={workspace.id}
              onClick={() => {
                open(workspace.id);
              }}
            >
              {workspace.name}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Hero({
  onPick,
  workspace,
  own,
}: {
  readonly onPick: (text: string) => void;
  readonly workspace: Workspace;
  readonly own: readonly Workspace[];
}): JSX.Element {
  const { t } = useI18n();
  const isOwn = !isPersonal(workspace);
  const starters = isOwn && workspace.starters.length > 0 ? workspace.starters : undefined;
  return (
    <div className={composer.welcome} data-workspace={workspace.id}>
      <Welcome
        variant="borderless"
        className={classNames(composer.welcomeCard)}
        icon={<LogoMark size={56} mood="blink" />}
        title={isOwn ? workspace.name : t("chat.hero")}
        description={
          isOwn
            ? t("chat.workspaceLead", { field: workspace.domain || workspace.name })
            : t("chat.empty")
        }
      />
      {isOwn && workspace.agents.length > 0 ? (
        <p className={styles.heroAgents}>
          {t("chat.workspaceAgents", {
            agents: workspace.agents.map((agent) => `@${agent.name}`).join(", "),
          })}
        </p>
      ) : null}
      <Prompts
        wrap
        className={classNames(styles.prompts)}
        aria-label={t("chat.suggestionsLabel")}
        items={
          starters === undefined
            ? SUGGESTIONS.map((key) => ({ key, label: t(key) }))
            : starters.map((starter, index) => ({
                key: `starter-${String(index)}`,
                label: starter,
              }))
        }
        onItemClick={({ data }) => {
          const key = data.key;
          onPick(
            starters === undefined
              ? t(key as MessageKey)
              : (starters[Number(key.replace("starter-", ""))] ?? ""),
          );
        }}
      />
      {isOwn ? null : <HeroModes own={own} />}
    </div>
  );
}

const hostOfUrl = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    // Converted to an outcome: shown as "the page" when the link does not parse.
    return "the page";
  }
};

/** The skills a question can be researched with before it is sent; each is switched on or off. */
function SkillBar({
  skills,
  quotes,
  isOn,
  isDisabled,
  onToggle,
}: {
  readonly skills: readonly ResearchSkill[];
  readonly quotes: readonly ToolQuote[] | undefined;
  readonly isOn: (skill: ResearchSkill) => boolean;
  readonly isDisabled: boolean;
  readonly onToggle: (skill: ResearchSkill) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <ul className={styles.skillBar} aria-label={t("chat.skills")} data-skill-bar="">
      {skills.map((skill) => {
        const listed = quotes?.find((entry) => entry.name === skill);
        const isMissing = quotes !== undefined && listed === undefined;
        return (
          <li key={skill}>
            <Button
              size="small"
              shape="round"
              className={classNames(styles.skillButton, isOn(skill) && styles.skillOn)}
              data-skill={skill}
              aria-pressed={isOn(skill)}
              disabled={isDisabled || isMissing}
              title={t(isMissing ? "chat.skillMissing" : SKILL_KEYS[skill].hint)}
              onClick={() => {
                onToggle(skill);
              }}
            >
              {isOn(skill) ? <Icon name="check" size={14} /> : null}
              {t(SKILL_KEYS[skill].label)}
              {listed === undefined ? null : (
                <span className={styles.skillPrice}>
                  {t("chat.priceShort", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })}
                </span>
              )}
            </Button>
          </li>
        );
      })}
    </ul>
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
      className={classNames(composer.model)}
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
        <span className={composer.modelOption}>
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
  const workspaces = useWorkspaces();
  const { opened } = workspaces;
  const workspaceOf = (id: string | undefined): Workspace | undefined =>
    id === undefined ? undefined : workspaces.list.find((listed) => listed.id === id);
  const outgoing = files.reduce(
    (text, file) => withAttachedFile(text, file.name, file.content),
    prompt,
  );
  const mention = mentionedAgent(prompt, opened.agents);
  const isHandedOff = mention?.opens !== undefined && mention.opens !== "chat";
  const counted = isHandedOff ? outgoing : workspaceContext(opened, mention) + outgoing;
  const isTooLong = !isPromptWithinCap(counted);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [isMentionDismissed, setIsMentionDismissed] = useState(false);
  const mentions = isMentionDismissed ? undefined : mentionOptions(prompt, opened.agents);
  const pickMention = (agent: WorkspaceAgent): void => {
    setPrompt(withMention(prompt, agent));
    setMentionIndex(0);
    senderRef.current?.focus();
  };
  const onMentionKey = (event: KeyboardEvent): false | undefined => {
    if (mentions === undefined) return undefined;
    const count = mentions.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMentionIndex((mentionIndex + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
      return false;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      const agent = mentions[mentionIndex] ?? mentions[0];
      if (agent !== undefined) pickMention(agent);
      return false;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setIsMentionDismissed(true);
      return false;
    }
    return undefined;
  };
  const own = workspaces.list.filter((listed) => !isPersonal(listed));
  const toolSkills = skillsOf(opened, mention).filter(
    (skill): skill is ResearchSkill => skill !== "charts",
  );
  const [researchOn, setResearchOn] = useState<ReadonlySet<ResearchSkill>>(new Set());
  const [researching, setResearching] = useState<
    { readonly step: ResearchStep | "start"; readonly url?: string } | undefined
  >(undefined);
  const isResearchOn = (skill: ResearchSkill): boolean =>
    researchOn.has(skill) && toolSkills.includes(skill);
  const toggleResearch = (skill: ResearchSkill): void => {
    const next = new Set(researchOn);
    if (next.has(skill)) next.delete(skill);
    else next.add(skill);
    setResearchOn(next);
  };
  const hasSkillBar =
    !isPersonal(opened) && !isHandedOff && toolSkills.length > 0 && services.tools !== undefined;
  const [isToolsWanted, setIsToolsWanted] = useState(false);
  const toolQuotes = useToolQuotes((isToolsWanted || hasSkillBar) && services.tools !== undefined);
  const menuTools = (toolQuotes ?? []).filter((listed) => MENU_TOOLS.has(listed.name));
  const [pickedTool, setPickedTool] = useState<ToolQuote>();
  const toolText =
    mention === undefined
      ? prompt
      : prompt.replace(new RegExp(`@${escapeRegExp(mention.name)}`, "i"), "");
  const toolState = useToolState(services.tools);
  const isToolPaying = isToolBusy(toolState) || researching !== undefined;
  // While part of the channel is withdrawn, no channel can pay: the send waits for the new one.
  const setupState = useRedeemSetupState(getPageRedeemSetup());
  const isWithdrawing =
    withdrawalOf(setupState) !== undefined &&
    (setupState.kind === "working" || setupState.kind === "unknown");
  const canSend =
    quote.kind === "ready" &&
    !state.hasPending &&
    !isToolPaying &&
    !isWithdrawing &&
    outgoing.trim() !== "" &&
    !isTooLong;
  const canHandOff = isHandedOff && !state.hasPending && !isToolPaying && prompt.trim() !== "";
  const lastMessage = state.messages.at(-1);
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

  const handOver = (agent: WorkspaceAgent): void => {
    const route = agent.opens;
    if (route === undefined || route === "chat") return;
    const text = prompt.replace(new RegExp(`@${escapeRegExp(agent.name)}`, "i"), "").trim();
    const role = agent.role.trim() === "" ? "" : `\n\n${agent.role.trim()}`;
    handOff({
      route,
      text: route === "agent" ? `${text}${role}` : text,
      ...(agent.aspectRatio === undefined ? {} : { aspectRatio: agent.aspectRatio }),
    });
    setPrompt("");
    setFiles([]);
    window.location.hash = routeHref(route);
  };

  const send = (): void => {
    if (canHandOff) {
      handOver(mention);
      return;
    }
    if (!canSend) return;
    setPrompt("");
    setFiles([]);
    setAttachRefusal(undefined);
    const agent = mention === undefined ? {} : { agent: mention };
    const isLong = isDocumentMode && documentQuoteOf(quote) !== undefined;
    const deliver = (text: string): void => {
      void (isDocumentMode
        ? session.send(documentPrompt(text, isLong), { isDocument: true, ...agent })
        : session.send(text, agent));
    };
    const skills = new Set(toolSkills.filter(isResearchOn));
    if (skills.size === 0 || services.tools === undefined || toolQuotes === undefined) {
      deliver(outgoing);
      return;
    }
    void researchThenSend(services.tools, toolQuotes, skills, deliver);
  };

  // Each use is paid and attached as a file, as one picked by hand; the question goes after.
  // A use that does not end done keeps the question in the box, and the tool window shows that
  // use: a payment not confirmed yet is checked again there, never paid twice.
  const researchThenSend = async (
    runner: ToolRunner,
    quotes: readonly ToolQuote[],
    skills: ReadonlySet<ResearchSkill>,
    deliver: (text: string) => void,
  ): Promise<void> => {
    const asked = { prompt, files, outgoing };
    setResearching({ step: "start" });
    const result = await research({
      runner,
      text: toolText,
      skills,
      quotes,
      onStep: (step, url) => {
        setResearching({ step, ...(url === undefined ? {} : { url }) });
      },
    });
    setResearching(undefined);
    if ("stopped" in result) {
      setPrompt(asked.prompt);
      setFiles(asked.files);
      return;
    }
    // The question always goes; the findings go as far as the message's size allows.
    let found = [...result.files];
    const withFound = (): string =>
      found.reduce((text, file) => withAttachedFile(text, file.name, file.content), asked.outgoing);
    const context = isHandedOff ? "" : workspaceContext(opened, mention);
    while (found.length > 0 && !isPromptWithinCap(context + withFound()))
      found = found.slice(0, -1);
    deliver(withFound());
  };

  const sendAgain = (message: ChatMessage): void => {
    if (state.hasPending) return;
    const agent = opened.agents.find((listed) => listed.name === message.agentName);
    void session.send(message.prompt, {
      ...(agent === undefined ? {} : { agent }),
      ...(message.limit === "WORKSPACE_BUDGET_REACHED" ? { isBudgetWaived: true } : {}),
    });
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
    ...(menuTools.length === 0
      ? []
      : [
          { type: "divider" as const },
          {
            type: "group" as const,
            label: t("tools.menu"),
            children: menuTools.map((listed) => ({
              key: `tool-${listed.name}`,
              disabled: state.hasPending || isToolPaying,
              label: (
                <span className={styles.toolLabel}>
                  <strong>{t(TOOL_KEYS[listed.name].title)}</strong>
                  <small>
                    {t("tools.menuHint", { cents: formatUsdMicrosAsCents(listed.priceUsdMicros) })}
                  </small>
                </span>
              ),
              onClick: () => {
                setPickedTool(listed);
              },
            })),
          },
        ]),
  ];

  return (
    <section className={composer.screen}>
      <h1 className={composer.srTitle} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      {state.messages.length === 0 ? (
        <Hero
          workspace={opened}
          own={own}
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
              workspace={workspaceOf(message.workspaceId)}
              {...(message.status === "limit-reached"
                ? {
                    priceShannons: priceOf(message.model),
                    onSendAgain: () => {
                      sendAgain(message);
                    },
                  }
                : {})}
            />
          ))}
        </ol>
      )}
      <div ref={endRef} />
      <div className={composer.dock}>
        {hasSkillBar ? (
          <SkillBar
            skills={toolSkills}
            quotes={toolQuotes}
            isOn={isResearchOn}
            isDisabled={state.hasPending || isToolPaying}
            onToggle={toggleResearch}
          />
        ) : null}
        {researching === undefined ? null : (
          <p className={styles.researching} role="status" data-researching={researching.step}>
            <span className={styles.researchDot} aria-hidden="true" />
            {researching.step === "read"
              ? t("chat.research.reading", { host: hostOfUrl(researching.url ?? "") })
              : t("chat.research.searching")}
          </p>
        )}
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
          {mentions === undefined ? null : (
            <MentionList
              id="mention-list"
              options={mentions}
              activeIndex={mentionIndex}
              hint={(agent) =>
                agent.opens === undefined ? agent.model : t(OPENS_HINTS[agent.opens])
              }
              onPick={pickMention}
            />
          )}
          <Sender
            ref={senderRef}
            className={classNames(composer.sender)}
            components={SENDER_COMPONENTS}
            value={prompt}
            placeholder={t(isPersonal(opened) ? "chat.placeholder" : "chat.placeholderWorkspace")}
            submitType={submitTypeOf()}
            autoSize={{ minRows: 1, maxRows: 8 }}
            onKeyDown={onMentionKey}
            onChange={(value) => {
              setPrompt(value);
              setMentionIndex(0);
              setIsMentionDismissed(false);
            }}
            onSubmit={send}
            suffix={false}
            footer={(_, { components }) => (
              <div className={composer.senderFoot}>
                <div className={composer.senderTools}>
                  <Dropdown
                    menu={{ items: tools }}
                    trigger={["click"]}
                    placement="topLeft"
                    onOpenChange={(isOpen) => {
                      if (isOpen) setIsToolsWanted(true);
                    }}
                  >
                    <Button
                      shape="circle"
                      aria-label={t("chat.tools")}
                      icon={<Icon name="plus" size={18} />}
                    />
                  </Dropdown>
                  <ModeSelect opened={opened} own={own} />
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
                  disabled={!canSend && !canHandOff}
                  icon={<Icon name="send" size={18} />}
                />
              </div>
            )}
          />
        </PromptLabel>
        {services.tools === undefined ? null : (
          <ToolDialog
            key={pickedTool?.name ?? "closed"}
            runner={services.tools}
            isHidden={researching !== undefined}
            quote={pickedTool}
            initialText={toolText}
            onAttach={(file) => {
              setFiles((current) => [
                ...current.filter((listed) => listed.name !== file.name),
                file,
              ]);
              senderRef.current?.focus();
            }}
            onClose={() => {
              setPickedTool(undefined);
              setIsToolsWanted(false);
            }}
          />
        )}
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
          <p className={composer.tooLong} role="status" data-attach-refused={attachRefusal}>
            {t(`chat.${attachRefusal}`, { size: String(ATTACH_MAX_BYTES / 1024) })}
          </p>
        )}
        {isTooLong ? (
          <p id="composer-too-long" className={composer.tooLong} role="status">
            {t("composer.tooLong", {
              over: String(promptByteLength(counted) - PROMPT_MAX_BYTES),
            })}
          </p>
        ) : null}
        {isWithdrawing ? (
          <p className={styles.hint} role="status" data-withdrawing="">
            {t("chat.withdrawing")}
          </p>
        ) : null}
        {state.balanceShannons === undefined ? null : (
          <p className={composer.balance} data-balance="">
            <Icon name="wallet" size={14} />
            {t("chat.balance", { amount: formatCkb(state.balanceShannons) })}
          </p>
        )}
      </div>
    </section>
  );
}

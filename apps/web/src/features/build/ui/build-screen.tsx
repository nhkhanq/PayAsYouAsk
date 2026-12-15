import { Bubble, Sender } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import {
  Alert,
  Button,
  Card,
  Collapse,
  Flex,
  Progress,
  Segmented,
  Select,
  Steps,
  Typography,
} from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import type { AgentStepStatus } from "#src/features/agent/agent-run.ts";
import {
  BUILD_REQUEST_MAX_LENGTH,
  MAX_FIX_STEPS,
  estimateBuild,
  filesLeft,
  SCAFFOLD_PATHS,
  type BuildState,
  type BuildStep,
  type BuildStopReason,
} from "#src/features/build/build-agent.ts";
import type { BuildVersion, SavedProject } from "#src/features/build/builder-store.ts";
import { bundleProject } from "#src/features/build/bundle.ts";
import {
  defaultAppModel,
  getPageBuilder,
  planQuoteOf,
  usePageBuilderView,
  type BuilderView,
  type PageBuilder,
} from "#src/features/build/page-builder.ts";
import {
  attachPreview,
  PREVIEW_PAGE,
  PREVIEW_SANDBOX,
  type PreviewMessage,
} from "#src/features/build/preview-host.ts";
import { fileTree, type TreeNode } from "#src/features/build/file-tree.ts";
import { orderedPaths, type ProjectFiles } from "#src/features/build/project.ts";
import type { ShareResult } from "#src/features/build/share-client.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import type { QuoteView } from "#src/shared/api/quote-view.ts";
import { baseModelOf, type ChatQuote } from "#src/shared/api/service-client.ts";
import {
  getPageChatSession,
  useChatSessionState,
  useHasPending,
} from "#src/features/chat/use-chat-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { ConfirmDelete } from "#src/shared/ui/confirm-delete.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { PendingNotice } from "#src/features/chat/ui/pending-notice.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { useNodeStatus } from "#src/shared/node/use-node-status.ts";
import styles from "#src/features/build/ui/build-screen.module.css";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { hasHandoff, takeHandoff } from "#src/features/workspaces/handoff.ts";
import { StepIcon } from "#src/shared/ui/step-icon.tsx";

// A run plans, writes a few files and fixes twice: room for about eight steps by default.
const PROBLEMS_PANEL = "problems";
const LIVE_ERRORS_MAX = 5;

type PreviewWidth = "phone" | "desktop";
type PanelView = "preview" | "code";
const PREVIEW_WIDTHS: readonly PreviewWidth[] = ["phone", "desktop"];
const PANEL_VIEWS: readonly PanelView[] = ["preview", "code"];
const WIDTH_KEYS: Readonly<Record<PreviewWidth, MessageKey>> = {
  phone: "build.phone",
  desktop: "build.desktop",
};
const PANEL_KEYS: Readonly<Record<PanelView, MessageKey>> = {
  preview: "build.preview",
  code: "build.code",
};

const IDEAS = [
  { key: "snake", label: "build.idea.snake", prompt: "build.idea.snakePrompt" },
  { key: "pomodoro", label: "build.idea.pomodoro", prompt: "build.idea.pomodoroPrompt" },
  { key: "expenses", label: "build.idea.expenses", prompt: "build.idea.expensesPrompt" },
  { key: "quiz", label: "build.idea.quiz", prompt: "build.idea.quizPrompt" },
  { key: "landing", label: "build.idea.landing", prompt: "build.idea.landingPrompt" },
  { key: "drawing", label: "build.idea.drawing", prompt: "build.idea.drawingPrompt" },
] as const satisfies readonly {
  readonly key: string;
  readonly label: MessageKey;
  readonly prompt: MessageKey;
}[];

const STATUS_KEYS: Readonly<Record<AgentStepStatus, MessageKey>> = {
  waiting: "agent.status.waiting",
  running: "agent.status.running",
  done: "agent.status.done",
  "not-charged": "agent.status.notCharged",
  unknown: "agent.status.unknown",
};

const STEP_STATUS: Readonly<Record<AgentStepStatus, "wait" | "process" | "finish" | "error">> = {
  waiting: "wait",
  running: "process",
  done: "finish",
  "not-charged": "error",
  unknown: "error",
};

const STOP_KEYS: Readonly<Record<Exclude<BuildStopReason, "still-broken">, MessageKey>> = {
  done: "build.stop.done",
  "nothing-written": "build.stop.nothingWritten",
  user: "agent.stop.user",
  budget: "agent.stop.budget",
  "step-cap": "agent.stop.stepCap",
  "no-price": "agent.stop.noPrice",
  "step-failed": "agent.stop.stepFailed",
  "step-not-charged": "agent.stop.stepNotCharged",
  "plan-unreadable": "agent.stop.planUnreadable",
};

const totalOf = (quote: ChatQuote): bigint => quote.priceShannons + quote.feeShannons;

const fileNameOf = (title: string): string => {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${slug === "" ? "app" : slug}.html`;
};

function downloadHtml(title: string, files: ProjectFiles): void {
  const { html } = bundleProject(files, { isPreview: false });
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileNameOf(title);
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

type BuildScreenProps = {
  readonly builder?: PageBuilder;
  readonly quote?: QuoteView;
  readonly session?: ChatSession;
};

export function BuildScreen(props: BuildScreenProps = {}): JSX.Element {
  const { t } = useI18n();
  const status = useNodeStatus();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("build.title"), brand: BRAND_NAME });
  }, [t]);

  if ("unsupported" in status) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("build.heroTitle")} lead={t("build.lead")} />
        <Alert type="info" showIcon data-state="unsupported" title={t("build.needsWallet")} />
      </section>
    );
  }
  const isReady = "phase" in status && status.phase === "ready";
  const builder = props.builder ?? getPageBuilder();
  const session = props.session ?? (props.builder === undefined ? getPageChatSession() : undefined);
  return props.quote === undefined ? (
    <SessionQuote builder={builder} isReady={isReady} session={session} />
  ) : (
    <Builder builder={builder} isReady={isReady} quote={props.quote} session={session} />
  );
}

function SessionQuote(props: {
  readonly builder: PageBuilder;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
}): JSX.Element {
  const { quote } = useChatSessionState(getPageChatSession());
  return <Builder {...props} quote={quote} />;
}

type BuilderProps = {
  readonly builder: PageBuilder;
  readonly isReady: boolean;
  readonly quote: QuoteView;
  readonly session: ChatSession | undefined;
};

function Builder(props: BuilderProps): JSX.Element {
  const view = usePageBuilderView(props.builder);
  const isOpenIdle = view.project !== undefined && view.project.state.phase !== "running";
  useEffect(() => {
    if (isOpenIdle && hasHandoff("build")) props.builder.close();
  }, [isOpenIdle, props.builder]);
  return view.project === undefined ? (
    <StartView {...props} view={view} />
  ) : (
    <Workspace builder={props.builder} view={view} project={view.project} quote={props.quote} />
  );
}

function StartView(props: BuilderProps & { readonly view: BuilderView }): JSX.Element {
  const { t, locale } = useI18n();
  const { builder, isReady, quote, view, session } = props;
  const hasPending = useHasPending(session);
  const [toRemove, setToRemove] = useState<{ readonly id: string; readonly title: string }>();
  const [request, setRequest] = useState(
    () => takeHandoff("build")?.text.slice(0, BUILD_REQUEST_MAX_LENGTH) ?? "",
  );
  const workspaces = useWorkspaces();
  const recent = inWorkspace(view.recent, workspaces.opened, workspaces.list);
  const appQuotes = quote.kind === "ready" ? (quote.appQuotes ?? []) : [];
  const appModel = defaultAppModel(quote, view.appModel);
  const appQuote = appQuotes.find((listed) => listed.model === appModel);
  const planQuote = planQuoteOf(quote, appModel);
  const planCeiling = planQuote === undefined ? undefined : totalOf(planQuote);
  const isOffered = appQuote !== undefined;
  const canStart = isReady && isOffered && !hasPending && request.trim() !== "";

  const start = (): void => {
    if (!canStart) return;
    if (builder.start({ request: request.trim() })) setRequest("");
  };

  const note = !isReady
    ? t("build.waitingForWallet")
    : quote.kind === "ready" && !isOffered
      ? t("build.notOffered")
      : planCeiling === undefined
        ? undefined
        : t("build.planNote", { price: formatCkb(planCeiling) });

  return (
    <section className={classNames(styles.screen, styles.start)}>
      <div className={styles.hero}>
        <LogoMark size={56} mood="idle" />
        <PageHeader title={t("build.heroTitle")} lead={t("build.lead")} />
      </div>
      {session === undefined ? null : <PendingNotice session={session} />}
      <Sender
        className={classNames(styles.sender)}
        value={request}
        placeholder={t("build.placeholder")}
        autoSize={{ minRows: 3, maxRows: 8 }}
        onChange={(value) => {
          setRequest(value.slice(0, BUILD_REQUEST_MAX_LENGTH));
        }}
        onSubmit={start}
        suffix={(_, { components }) => (
          <components.SendButton aria-label={t("build.start")} disabled={!canStart} />
        )}
      />
      <Flex gap={12} wrap align="center" className={styles.options}>
        {appQuotes.length === 0 ? null : (
          <Select
            className={classNames(styles.model)}
            aria-label={t("build.model")}
            value={appModel ?? null}
            popupMatchSelectWidth={false}
            onChange={(model: string) => {
              builder.selectModel(model);
            }}
            options={appQuotes.map((listed) => ({
              value: listed.model,
              label: t("build.modelOption", {
                model: baseModelOf(listed.model),
                price: formatCkb(totalOf(listed)),
              }),
            }))}
          />
        )}
        {note === undefined ? null : (
          <Typography.Text type="secondary" data-build-note="">
            {note}
          </Typography.Text>
        )}
      </Flex>
      <div className={styles.block}>
        <Typography.Title level={2} className={classNames(styles.blockTitle)}>
          {t("build.suggestions")}
        </Typography.Title>
        <Flex gap={8} wrap>
          {IDEAS.map((idea) => (
            <Button
              key={idea.key}
              shape="round"
              onClick={() => {
                setRequest(t(idea.prompt));
              }}
            >
              {t(idea.label)}
            </Button>
          ))}
        </Flex>
      </div>
      {recent.length === 0 ? null : (
        <div className={styles.block}>
          <Typography.Title level={2} className={classNames(styles.blockTitle)}>
            {t("build.recent")}
          </Typography.Title>
          <ul className={styles.recent}>
            {recent.map((summary) => (
              <li key={summary.id} className={styles.recentItem}>
                <button
                  type="button"
                  className={styles.recentOpen}
                  aria-label={t("build.open", { title: summary.title })}
                  onClick={() => {
                    void builder.open(summary.id);
                  }}
                >
                  <span className={styles.recentTitle}>{summary.title}</span>
                  <span className={styles.recentMeta}>
                    {t("build.recentMeta", {
                      count: String(summary.fileCount),
                      date: new Date(summary.updatedAtMs).toLocaleDateString(locale),
                    })}
                  </span>
                </button>
                <Button
                  type="text"
                  aria-label={t("build.delete", { title: summary.title })}
                  icon={<Icon name="trash" size={16} />}
                  onClick={() => {
                    setToRemove({ id: summary.id, title: summary.title });
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDelete
        title={toRemove?.title}
        body={t("confirmDelete.appBody")}
        onConfirm={() => {
          if (toRemove !== undefined) void builder.remove(toRemove.id);
          setToRemove(undefined);
        }}
        onCancel={() => {
          setToRemove(undefined);
        }}
      />
    </section>
  );
}

function Workspace(props: {
  readonly builder: PageBuilder;
  readonly view: BuilderView;
  readonly project: SavedProject;
  readonly quote: QuoteView;
}): JSX.Element {
  const { t } = useI18n();
  const { builder, view, project, quote } = props;
  const appModel = defaultAppModel(quote, view.appModel);
  const appQuote =
    quote.kind === "ready"
      ? quote.appQuotes?.find((listed) => listed.model === appModel)
      : undefined;
  const codeCeiling = appQuote === undefined ? undefined : totalOf(appQuote);
  const { state } = project;
  const isRunning = state.phase === "running";
  const hasFiles = Object.keys(state.files).length > 0;
  const [panel, setPanel] = useState<PanelView>("preview");

  return (
    <section className={classNames(styles.screen, styles.workspace)}>
      <div className={styles.toolbar}>
        <Button
          type="text"
          icon={<Icon name="back" size={16} />}
          disabled={isRunning}
          onClick={builder.close}
        >
          {t("build.allApps")}
        </Button>
        <PageHeader title={project.title} />
        <Flex gap={8} wrap align="center">
          <VersionPicker builder={builder} project={project} isDisabled={isRunning} />
          <Button
            icon={<Icon name="withdraw" size={16} />}
            disabled={!hasFiles}
            onClick={() => {
              downloadHtml(project.title, state.files);
            }}
          >
            {t("build.download")}
          </Button>
        </Flex>
      </div>
      <ShareBar builder={builder} project={project} isDisabled={isRunning || !hasFiles} />
      <div className={styles.split}>
        <div className={styles.side}>
          <RunPanel builder={builder} view={view} state={state} codeCeiling={codeCeiling} />
        </div>
        <div className={styles.main}>
          <Segmented<PanelView>
            value={panel}
            onChange={setPanel}
            options={PANEL_VIEWS.map((value) => ({ value, label: t(PANEL_KEYS[value]) }))}
          />
          {panel === "preview" ? (
            <PreviewPanel
              files={state.files}
              isRunning={isRunning}
              runningStep={runningStepTitle(t, state)}
            />
          ) : (
            <CodePanel files={state.files} />
          )}
        </div>
      </div>
    </section>
  );
}

function versionLabel(t: ReturnType<typeof useI18n>["t"], version: BuildVersion): string {
  switch (version.kind) {
    case "plan":
      return t("build.versionKind.plan");
    case "write":
      return t("build.versionKind.write", { label: version.label });
    case "continue":
      return t("build.versionKind.continue", { label: version.label });
    case "fix":
      return t("build.versionKind.fix");
    case "edit":
      return t("build.versionKind.edit", { label: version.label });
    case "restore":
      return t("build.versionKind.restore", { label: version.label });
  }
}

function VersionPicker(props: {
  readonly builder: PageBuilder;
  readonly project: SavedProject;
  readonly isDisabled: boolean;
}): JSX.Element | null {
  const { t } = useI18n();
  const { versions } = props.project;
  if (versions.length < 2) return null;
  return (
    <Select
      className={classNames(styles.version)}
      aria-label={t("build.version")}
      value={versions.length - 1}
      disabled={props.isDisabled}
      popupMatchSelectWidth={false}
      onChange={(index: number) => {
        if (index !== versions.length - 1) props.builder.restore(index);
      }}
      options={versions.map((version, index) => ({
        value: index,
        label: t("build.versionOption", {
          number: String(index + 1),
          label: versionLabel(t, version),
        }),
      }))}
    />
  );
}

function ShareBar(props: {
  readonly builder: PageBuilder;
  readonly project: SavedProject;
  readonly isDisabled: boolean;
}): JSX.Element {
  const { t, locale } = useI18n();
  const [isSharing, setIsSharing] = useState(false);
  const [failure, setFailure] = useState<ShareResult | undefined>(undefined);
  const { share } = props.project;

  const run = (): void => {
    setIsSharing(true);
    setFailure(undefined);
    void props.builder
      .share()
      .then((result) => {
        if (!("ok" in result)) setFailure(result);
      })
      .finally(() => {
        setIsSharing(false);
      });
  };

  return (
    <Flex vertical gap={8} className={styles.share}>
      <Flex gap={12} wrap align="center">
        <Button
          type="primary"
          icon={<Icon name="share" size={16} />}
          disabled={props.isDisabled || isSharing}
          onClick={run}
        >
          {t(isSharing ? "build.sharing" : "build.share")}
        </Button>
        {share === undefined ? null : (
          <Typography.Text copyable={{ text: share.url }} className={classNames(styles.link)}>
            <a href={share.url} target="_blank" rel="noopener noreferrer">
              {share.url}
            </a>
          </Typography.Text>
        )}
      </Flex>
      {share === undefined ? null : (
        <Typography.Text type="secondary" data-share-ready="">
          {t("build.shareReady", { date: new Date(share.expiresAtMs).toLocaleString(locale) })}{" "}
          {t("build.shareNote")}
        </Typography.Text>
      )}
      {failure === undefined ? null : (
        <Alert
          type="warning"
          showIcon
          data-share-failed=""
          title={
            "refuse" in failure
              ? t("build.shareFailed", { code: failure.refuse })
              : t("build.shareUnavailable")
          }
        />
      )}
    </Flex>
  );
}

function stepTitle(t: ReturnType<typeof useI18n>["t"], step: BuildStep): string {
  switch (step.kind) {
    case "plan":
      return t("build.step.plan");
    case "write":
      return t("build.step.write", { file: step.title });
    case "continue":
      return t("build.step.continue", { file: step.title });
    case "fix":
      return t("build.step.fix");
    case "edit":
      return t("build.step.edit", { change: step.title });
  }
}

function RunPanel(props: {
  readonly builder: PageBuilder;
  readonly view: BuilderView;
  readonly state: BuildState;
  readonly codeCeiling: bigint | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { builder, view, state, codeCeiling } = props;
  const changeEstimate = codeCeiling === undefined ? undefined : estimateBuild(1, codeCeiling);
  const [instruction, setInstruction] = useState("");
  const isRunning = state.phase === "running";
  const percent =
    state.budgetShannons === 0n
      ? 0
      : Math.min(100, Number((state.spentShannons * 100n) / state.budgetShannons));
  const totalPaid = state.steps.reduce((sum, step) => sum + step.costShannons, 0n);
  const { stopReason } = state;

  const change = (): void => {
    const text = instruction.trim();
    if (text === "" || isRunning) return;
    const isStarted = builder.change({ instruction: text.slice(0, BUILD_REQUEST_MAX_LENGTH) });
    if (isStarted) setInstruction("");
  };

  return (
    <div className={styles.runPanel}>
      <div className={styles.runScroll}>
        <div>
          <Typography.Text type="secondary" className={classNames(styles.label)}>
            {t("build.request")}
          </Typography.Text>
          <Bubble placement="end" variant="filled" shape="corner" content={state.request} />
        </div>
        <Card size="small" className={classNames(styles.card)}>
          <div role="status" data-phase={state.phase}>
            <Flex justify="space-between" gap={8}>
              <Typography.Text strong>
                {t("agent.spent", { spent: formatCkb(state.spentShannons) })}
              </Typography.Text>
              <Typography.Text type="secondary">
                {t("agent.ofBudget", { budget: formatCkb(state.budgetShannons) })}
              </Typography.Text>
            </Flex>
            <Progress
              percent={percent}
              showInfo={false}
              size="small"
              aria-label={t("build.budgetTitle")}
            />
            <Typography.Text type="secondary" data-total-paid="">
              {t("build.totalPaid", { total: formatCkb(totalPaid) })}
            </Typography.Text>
          </div>
        </Card>
        <Steps
          orientation="vertical"
          size="small"
          items={state.steps.map((step, index) => ({
            key: `${String(index)}-${step.kind}`,
            title: stepTitle(t, step),
            status: STEP_STATUS[step.status],
            icon: <StepIcon status={STEP_STATUS[step.status]} />,
            content: <StepDetail step={step} />,
          }))}
        />
        <WaitingCard builder={builder} view={view} state={state} />
        {isRunning ? null : (
          <ResumeBuildCard builder={builder} state={state} codeCeiling={codeCeiling} />
        )}
        {state.isChecking === true ? (
          <Bubble
            placement="start"
            variant="borderless"
            avatar={<LogoMark size={28} mood="think" />}
            content={t("build.checking")}
            loading
          />
        ) : null}
        {stopReason === undefined ? null : (
          <Alert
            type={stopReason === "done" ? "success" : "warning"}
            showIcon
            data-stop={stopReason}
            title={
              stopReason === "still-broken"
                ? t("build.stop.stillBroken", { count: String(MAX_FIX_STEPS) })
                : t(STOP_KEYS[stopReason])
            }
          />
        )}
        {state.problems.length === 0 || isRunning ? null : (
          <Collapse
            size="small"
            items={[
              {
                key: PROBLEMS_PANEL,
                label: t("build.problems"),
                children: (
                  <ul className={styles.problems}>
                    {state.problems.map((problem, index) => (
                      <li key={`${String(index)}-${problem}`}>{problem}</li>
                    ))}
                  </ul>
                ),
              },
            ]}
          />
        )}
      </div>
      <div className={styles.runDock}>
        {isRunning ? (
          <Button
            danger
            disabled={view.isStopping}
            onClick={() => {
              builder.stop();
            }}
          >
            {t(view.isStopping ? "agent.stopping" : "agent.stopButton")}
          </Button>
        ) : (
          <Sender
            className={classNames(styles.sender)}
            value={instruction}
            placeholder={t("build.changePlaceholder")}
            autoSize={{ minRows: 1, maxRows: 5 }}
            onChange={(value) => {
              setInstruction(value.slice(0, BUILD_REQUEST_MAX_LENGTH));
            }}
            onSubmit={change}
            suffix={(_, { components }) => (
              <components.SendButton
                aria-label={t("build.change")}
                disabled={instruction.trim() === ""}
              />
            )}
          />
        )}
        {isRunning || changeEstimate === undefined ? null : (
          <Typography.Text type="secondary" data-change-note="">
            {t("build.changeNote", {
              typical: formatCkb(changeEstimate.typicalShannons),
              max: formatCkb(changeEstimate.maxShannons),
            })}
          </Typography.Text>
        )}
      </div>
    </div>
  );
}

/** A stopped build with files left: what they should cost, and a button to write them. */
function ResumeBuildCard(props: {
  readonly builder: PageBuilder;
  readonly state: BuildState;
  readonly codeCeiling: bigint | undefined;
}): JSX.Element | null {
  const { t } = useI18n();
  const left = filesLeft(props.state);
  const estimate =
    left.length === 0 || props.codeCeiling === undefined
      ? undefined
      : estimateBuild(left.length, props.codeCeiling);
  if (estimate === undefined) return null;
  return (
    <Card size="small" className={classNames(styles.card, styles.waiting)} data-resume="">
      <Flex vertical gap={12}>
        <Typography.Text strong>
          {t("build.resume.title", { count: String(left.length) })}
        </Typography.Text>
        <Typography.Text type="secondary">
          {t("build.resume.body", {
            files: left.map((target) => target.path).join(", "),
            typical: formatCkb(estimate.typicalShannons),
            max: formatCkb(estimate.maxShannons),
          })}
        </Typography.Text>
        <div>
          <Button
            type="primary"
            onClick={() => {
              props.builder.resume();
            }}
          >
            {t("build.resume.yes", { max: formatCkb(estimate.maxShannons) })}
          </Button>
        </div>
      </Flex>
    </Card>
  );
}

/** What the run waits for: the user's yes to the estimate, or to more for the next step. */
function WaitingCard(props: {
  readonly builder: PageBuilder;
  readonly view: BuilderView;
  readonly state: BuildState;
}): JSX.Element | null {
  const { t } = useI18n();
  const { builder, view, state } = props;
  const { waitingFor } = state;
  const offered = view.offeredShannons;
  if (waitingFor === undefined || offered === undefined) return null;
  const isApprove = waitingFor.kind === "approve";
  return (
    <Card
      size="small"
      className={classNames(styles.card, styles.waiting)}
      data-waiting={waitingFor.kind}
    >
      <Flex vertical gap={12}>
        <Typography.Text strong>
          {t(isApprove ? "build.approve.title" : "build.more.title")}
        </Typography.Text>
        <Typography.Text type="secondary">
          {waitingFor.kind === "approve"
            ? t("build.approve.body", {
                files: String(waitingFor.estimate.files),
                typical: formatCkb(waitingFor.estimate.typicalShannons),
                max: formatCkb(waitingFor.estimate.maxShannons),
              })
            : t("build.more.body", { needed: formatCkb(waitingFor.neededShannons) })}
        </Typography.Text>
        <Flex gap={8} wrap>
          <Button
            type="primary"
            onClick={() => {
              builder.answer(true);
            }}
          >
            {t(isApprove ? "build.approve.yes" : "build.more.yes", { max: formatCkb(offered) })}
          </Button>
          <Button
            onClick={() => {
              builder.answer(false);
            }}
          >
            {t(isApprove ? "build.approve.no" : "build.more.no")}
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}

function StepDetail({ step }: { readonly step: BuildStep }): JSX.Element {
  const { t } = useI18n();
  return (
    <Flex vertical gap={4}>
      <Typography.Text type="secondary">{t(STATUS_KEYS[step.status])}</Typography.Text>
      {step.status === "done" ? (
        <Typography.Text type="secondary">
          {t("agent.paidBy", {
            model: baseModelOf(step.model ?? ""),
            cost: formatCkb(step.costShannons),
          })}
        </Typography.Text>
      ) : step.detail === undefined ? null : (
        <Typography.Text type="secondary">
          {t("agent.detail", { detail: step.detail, cost: formatCkb(step.costShannons) })}
        </Typography.Text>
      )}
      {step.detail === "CUT" ? (
        <Typography.Text type="warning">{t("build.detail.cut")}</Typography.Text>
      ) : null}
    </Flex>
  );
}

/** What the agent is doing now, said over the preview while it works. */
function runningStepTitle(
  t: ReturnType<typeof useI18n>["t"],
  state: BuildState,
): string | undefined {
  if (state.phase !== "running") return undefined;
  if (state.isChecking === true) return t("build.checking");
  const step = state.steps.at(-1);
  return step?.status === "running" ? stepTitle(t, step) : t("build.thinking");
}

// A preview that has not said it loaded is shown anyway after this long: an app may never say so.
const LOAD_WAIT_MS = 4000;

function PreviewPanel(props: {
  readonly files: ProjectFiles;
  readonly isRunning: boolean;
  readonly runningStep: string | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { files, isRunning, runningStep } = props;
  const [width, setWidth] = useState<PreviewWidth>("desktop");
  const [runCount, setRunCount] = useState(0);
  const [liveErrors, setLiveErrors] = useState<readonly string[]>([]);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const html = useMemo(() => bundleProject(files, { isPreview: true }).html, [files]);
  const hasFiles = Object.keys(files).some((path) => !SCAFFOLD_PATHS.includes(path));
  const frameKey = `${String(runCount)}-${String(html.length)}-${html.slice(-64)}`;
  const [loadedKey, setLoadedKey] = useState<string | undefined>(undefined);
  const isLoaded = loadedKey === frameKey;

  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null || !hasFiles) return undefined;
    setLiveErrors([]);
    const timer = setTimeout(() => {
      setLoadedKey(frameKey);
    }, LOAD_WAIT_MS);
    const detach = attachPreview(window, frame, html, (message: PreviewMessage) => {
      if (message.kind === "loaded") setLoadedKey(frameKey);
      if (message.kind !== "error" || message.message === "") return;
      setLiveErrors((current) =>
        current.includes(message.message) || current.length >= LIVE_ERRORS_MAX
          ? current
          : [...current, message.message],
      );
    });
    return () => {
      clearTimeout(timer);
      detach();
    };
  }, [html, runCount, hasFiles, frameKey]);

  return (
    <Flex vertical gap={12} className={styles.previewPanel}>
      <Flex gap={8} wrap align="center" justify="space-between">
        <Segmented<PreviewWidth>
          value={width}
          onChange={setWidth}
          options={PREVIEW_WIDTHS.map((value) => ({
            value,
            label: t(WIDTH_KEYS[value]),
            icon: <Icon name={value === "phone" ? "phone" : "monitor"} size={16} />,
          }))}
        />
        <Button
          icon={<Icon name="refresh" size={16} />}
          disabled={!hasFiles}
          onClick={() => {
            setRunCount((count) => count + 1);
          }}
        >
          {t("build.reload")}
        </Button>
      </Flex>
      {liveErrors.length === 0 || isRunning ? null : (
        <Alert
          type="warning"
          showIcon
          data-live-errors=""
          title={t("build.livePreviewErrors")}
          description={
            <ul className={styles.problems}>
              {liveErrors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          }
        />
      )}
      <div className={styles.stage} data-width={width}>
        {runningStep === undefined && (!hasFiles || isLoaded) ? null : (
          <div className={styles.building} role="status" data-building="">
            <LogoMark size={48} mood="think" />
            <Typography.Text strong>{runningStep ?? t("build.starting")}</Typography.Text>
            <Typography.Text type="secondary">
              {t(runningStep === undefined ? "build.startingHint" : "build.buildingHint")}
            </Typography.Text>
            <div className={styles.buildingBar} aria-hidden="true" />
          </div>
        )}
        {hasFiles ? (
          <iframe
            // A new frame for each new page: the preview page writes one app per load.
            key={frameKey}
            ref={frameRef}
            className={styles.frame}
            data-loaded={isLoaded ? "" : undefined}
            src={PREVIEW_PAGE}
            sandbox={PREVIEW_SANDBOX}
            title={t("build.previewTitle")}
          />
        ) : (
          <Flex vertical align="center" justify="center" gap={12} className={styles.empty}>
            <LogoMark size={40} mood={isRunning ? "think" : "idle"} />
            <Typography.Text type="secondary">
              {t(isRunning ? "build.writing" : "build.noFiles")}
            </Typography.Text>
          </Flex>
        )}
      </div>
    </Flex>
  );
}

function CodePanel({ files }: { readonly files: ProjectFiles }): JSX.Element {
  const { t } = useI18n();
  const paths = orderedPaths(files);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const tree = fileTree(paths);
  const shown = picked !== undefined && paths.includes(picked) ? picked : paths[0];
  if (shown === undefined) {
    return <Typography.Text type="secondary">{t("build.noFiles")}</Typography.Text>;
  }
  const toggle = (path: string): void => {
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  const renderNodes = (nodes: readonly TreeNode[], depth: number): JSX.Element => (
    <ul className={styles.tree} role={depth === 0 ? "tree" : "group"}>
      {nodes.map((node) => {
        const indent = {
          paddingInlineStart: `calc(${String(depth)} * var(--space-4) + var(--space-2))`,
        };
        if (node.kind === "file") {
          return (
            <li key={node.path} role="treeitem" aria-selected={node.path === shown}>
              <button
                type="button"
                className={styles.fileButton}
                style={indent}
                aria-current={node.path === shown ? "true" : undefined}
                title={node.path}
                onClick={() => {
                  setPicked(node.path);
                }}
              >
                <Icon name="file" size={14} />
                <span className={styles.treeName}>{node.name}</span>
              </button>
            </li>
          );
        }
        const isOpen = !closed.has(node.path);
        return (
          <li key={node.path} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
            <button
              type="button"
              className={classNames(styles.fileButton, styles.folderButton)}
              style={indent}
              title={node.path}
              onClick={() => {
                toggle(node.path);
              }}
            >
              <span className={styles.chevron} data-open={isOpen ? "" : undefined}>
                <Icon name="chevron" size={12} />
              </span>
              <Icon name="folder" size={14} />
              <span className={styles.treeName}>{node.name}</span>
            </button>
            {isOpen ? renderNodes(node.children, depth + 1) : null}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className={styles.code}>
      <nav aria-label={t("build.files")} className={styles.fileList}>
        {renderNodes(tree, 0)}
      </nav>
      <div className={styles.sourcePane}>
        <p className={styles.breadcrumb} translate="no">
          {shown.split("/").join(" / ")}
        </p>
        <pre className={styles.source} tabIndex={0} aria-label={shown}>
          <code>{files[shown]}</code>
        </pre>
      </div>
    </div>
  );
}

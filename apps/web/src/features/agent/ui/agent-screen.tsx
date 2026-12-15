import { Bubble, Sender } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Flex,
  Input,
  Progress,
  Space,
  Steps,
  Typography,
} from "antd";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { JSX } from "react";
import {
  AGENT_GOAL_MAX_LENGTH,
  FINAL_TITLE,
  AGENT_MAX_STEPS,
  agentDocument,
  type AgentState,
  type AgentStep,
  type AgentStepStatus,
  type AgentStopReason,
} from "#src/features/agent/agent-run.ts";
import {
  getPageDocumentStore,
  type DocumentStore,
  type SavedDocument,
} from "#src/features/agent/agent-documents.ts";
import { getPageAgent, usePageAgentState, type PageAgent } from "#src/features/agent/page-agent.ts";
import type { ChatSession } from "#src/features/chat/chat-session.ts";
import { getPageChatSession, useHasPending } from "#src/features/chat/use-chat-session.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { DocumentDownloads } from "#src/shared/ui/document-downloads.tsx";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { ConfirmDelete } from "#src/shared/ui/confirm-delete.tsx";
import { Icon } from "#src/shared/ui/icon.tsx";
import { MarkdownView } from "#src/shared/ui/markdown-view.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { PendingNotice } from "#src/features/chat/ui/pending-notice.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { useNodeStatus } from "#src/shared/node/use-node-status.ts";
import styles from "#src/features/agent/ui/agent-screen.module.css";
import { inWorkspace, useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { hasHandoff, takeHandoff } from "#src/features/workspaces/handoff.ts";
import { StepIcon } from "#src/shared/ui/step-icon.tsx";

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

const STOP_KEYS: Readonly<Record<AgentStopReason, MessageKey>> = {
  done: "agent.stop.done",
  user: "agent.stop.user",
  budget: "agent.stop.budget",
  "step-cap": "agent.stop.stepCap",
  "no-price": "agent.stop.noPrice",
  "step-failed": "agent.stop.stepFailed",
  "step-not-charged": "agent.stop.stepNotCharged",
  "plan-unreadable": "agent.stop.planUnreadable",
};

export function AgentScreen({
  agent,
  session,
  documents,
}: {
  readonly agent?: PageAgent;
  readonly session?: ChatSession;
  readonly documents?: DocumentStore;
} = {}): JSX.Element {
  const { t } = useI18n();
  const status = useNodeStatus();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("agent.title"), brand: BRAND_NAME });
  }, [t]);

  useEffect(() => {
    if (!hasHandoff("agent")) return;
    (documents ?? getPageDocumentStore()).close();
    (agent ?? getPageAgent()).reset();
  }, [agent, documents]);

  if ("unsupported" in status) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("agent.title")} lead={t("agent.lead")} />
        <Alert type="info" showIcon data-state="unsupported" title={t("agent.needsWallet")} />
      </section>
    );
  }
  const isReady = "phase" in status && status.phase === "ready";
  const paidThrough = session ?? (agent === undefined ? getPageChatSession() : undefined);
  const kept = documents ?? (agent === undefined ? getPageDocumentStore() : undefined);
  return (
    <AgentRunner
      agent={agent ?? getPageAgent()}
      isReady={isReady}
      session={paidThrough}
      documents={kept}
    />
  );
}

function AgentRunner(props: {
  readonly agent: PageAgent;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
  readonly documents: DocumentStore | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { agent, isReady, session, documents } = props;
  const state = usePageAgentState(agent);
  const opened = useOpenedDocument(documents);

  if (opened !== undefined && documents !== undefined) {
    return (
      <section className={styles.screen}>
        <DocumentView document={opened} documents={documents} />
      </section>
    );
  }
  return (
    <section className={styles.screen}>
      <PageHeader title={t("agent.title")} lead={t("agent.lead")} />
      {state === undefined ? (
        <>
          <GoalForm agent={agent} isReady={isReady} session={session} />
          {documents === undefined ? null : <DocumentList documents={documents} />}
        </>
      ) : (
        <AgentThread agent={agent} state={state} />
      )}
    </section>
  );
}

const NO_DOCUMENTS: readonly SavedDocument[] = [];
const noSubscribe = (): (() => void) => () => undefined;

function useDocuments(documents: DocumentStore | undefined): readonly SavedDocument[] {
  const read = (): readonly SavedDocument[] => documents?.list() ?? NO_DOCUMENTS;
  const workspaces = useWorkspaces();
  const saved = useSyncExternalStore(documents?.subscribe ?? noSubscribe, read, read);
  return useMemo(
    () => inWorkspace(saved, workspaces.opened, workspaces.list),
    [saved, workspaces.opened, workspaces.list],
  );
}

function useOpenedDocument(documents: DocumentStore | undefined): SavedDocument | undefined {
  const read = (): SavedDocument | undefined => documents?.opened();
  return useSyncExternalStore(documents?.subscribe ?? noSubscribe, read, read);
}

/** The documents finished on this device: open one again, or delete it after asking. */
function DocumentList({ documents }: { readonly documents: DocumentStore }): JSX.Element | null {
  const { t, locale } = useI18n();
  const saved = useDocuments(documents);
  const [toRemove, setToRemove] = useState<SavedDocument>();
  if (saved.length === 0) return null;
  return (
    <div className={styles.documents}>
      <Typography.Title level={2} className={classNames(styles.documentsTitle)}>
        {t("agent.documents")}
      </Typography.Title>
      <ul className={styles.documentList}>
        {saved.map((document) => (
          <li key={document.id} className={styles.documentItem}>
            <button
              type="button"
              className={styles.documentOpen}
              aria-label={t("agent.openDocument", { title: document.title })}
              onClick={() => {
                documents.open(document.id);
              }}
            >
              <Icon name="file" size={18} />
              <span className={styles.documentText}>
                <span className={styles.documentName}>{document.title}</span>
                <span className={styles.documentMeta}>
                  {t("agent.documentMeta", {
                    date: new Date(document.createdAtMs).toLocaleDateString(locale),
                    paid: formatCkb(document.spentShannons),
                  })}
                </span>
              </span>
            </button>
            <Button
              type="text"
              aria-label={t("agent.deleteDocument", { title: document.title })}
              icon={<Icon name="trash" size={16} />}
              onClick={() => {
                setToRemove(document);
              }}
            />
          </li>
        ))}
      </ul>
      <ConfirmDelete
        title={toRemove?.title}
        body={t("confirmDelete.documentBody")}
        onConfirm={() => {
          if (toRemove !== undefined) documents.remove(toRemove.id);
          setToRemove(undefined);
        }}
        onCancel={() => {
          setToRemove(undefined);
        }}
      />
    </div>
  );
}

/** A finished document opened again: read it, download it as Word or PDF. */
function DocumentView(props: {
  readonly document: SavedDocument;
  readonly documents: DocumentStore;
}): JSX.Element {
  const { t, locale } = useI18n();
  const { document, documents } = props;
  return (
    <Flex vertical gap={16}>
      <div>
        <Button
          type="text"
          icon={<Icon name="back" size={16} />}
          onClick={() => {
            documents.close();
          }}
        >
          {t("agent.backToAgent")}
        </Button>
      </div>
      <PageHeader title={document.title} />
      <Flex align="center" justify="space-between" gap={12} wrap>
        <Typography.Text type="secondary">
          {t("agent.documentMeta", {
            date: new Date(document.createdAtMs).toLocaleDateString(locale),
            paid: formatCkb(document.spentShannons),
          })}
        </Typography.Text>
        <DocumentDownloads title={document.title} markdown={document.markdown} />
      </Flex>
      <Card className={classNames(styles.card)} data-agent-document="">
        <MarkdownView markdown={document.markdown} />
      </Card>
    </Flex>
  );
}

function GoalForm(props: {
  readonly agent: PageAgent;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const hasPending = useHasPending(props.session);
  const [goal, setGoal] = useState(
    () => takeHandoff("agent")?.text.slice(0, AGENT_GOAL_MAX_LENGTH) ?? "",
  );
  const canStart = props.isReady && !hasPending && goal.trim() !== "";

  const start = (): void => {
    if (!canStart) return;
    props.agent.plan({ goal: goal.trim().slice(0, AGENT_GOAL_MAX_LENGTH), output: "document" });
  };

  return (
    <Flex vertical gap={12}>
      {props.session === undefined ? null : <PendingNotice session={props.session} />}
      <Sender
        className={classNames(styles.sender)}
        value={goal}
        placeholder={t("agent.goalPlaceholder")}
        autoSize={{ minRows: 2, maxRows: 6 }}
        onChange={(value) => {
          setGoal(value.slice(0, AGENT_GOAL_MAX_LENGTH));
        }}
        onSubmit={start}
        suffix={(_, { components }) => (
          <components.SendButton aria-label={t("agent.start")} disabled={!canStart} />
        )}
      />
      <Typography.Text type="secondary">
        {t(props.isReady ? "agent.planNote" : "agent.waitingForWallet")}
      </Typography.Text>
    </Flex>
  );
}

function AgentThread(props: {
  readonly agent: PageAgent;
  readonly state: AgentState;
}): JSX.Element {
  const { t } = useI18n();
  const { agent, state } = props;
  const plan = state.steps[0];
  const isPlanning =
    state.phase === "running" && state.steps.length <= 1 && plan?.status === "running";
  return (
    <Flex vertical gap={20}>
      <Bubble placement="end" variant="filled" shape="corner" content={state.goal} />
      {isPlanning ? (
        <Bubble
          placement="start"
          variant="borderless"
          avatar={<LogoMark size={28} mood="think" />}
          content={t("agent.planning")}
          loading
        />
      ) : null}
      {state.phase === "choosing" ? (
        <PickOptions agent={agent} state={state} />
      ) : (
        <AgentProgress agent={agent} state={state} />
      )}
    </Flex>
  );
}

function PickOptions(props: {
  readonly agent: PageAgent;
  readonly state: AgentState;
}): JSX.Element {
  const { t } = useI18n();
  const { agent, state } = props;
  const [options, setOptions] = useState<readonly string[]>(state.options ?? []);
  const [picked, setPicked] = useState<readonly string[]>(
    (state.options ?? []).slice(0, AGENT_MAX_STEPS),
  );
  const [extra, setExtra] = useState("");
  const isFull = picked.length >= AGENT_MAX_STEPS;
  const estimate = picked.length === 0 ? undefined : agent.estimate(picked.length);

  const add = (): void => {
    const title = extra.trim().slice(0, 200);
    if (title === "" || options.includes(title)) return;
    setOptions([...options, title]);
    if (!isFull) setPicked([...picked, title]);
    setExtra("");
  };

  return (
    <Card className={classNames(styles.card)} title={t("agent.pickTitle")}>
      <Flex vertical gap={16}>
        <Typography.Text type="secondary">
          {t("agent.pickHint", { max: String(AGENT_MAX_STEPS) })}
        </Typography.Text>
        <Checkbox.Group
          className={classNames(styles.options)}
          value={[...picked]}
          onChange={(values) => {
            setPicked(values.slice(0, AGENT_MAX_STEPS));
          }}
          options={options.map((option) => ({
            label: option,
            value: option,
            disabled: isFull && !picked.includes(option),
          }))}
        />
        <Space.Compact block>
          <Input
            value={extra}
            maxLength={200}
            placeholder={t("agent.addPlaceholder")}
            aria-label={t("agent.addPlaceholder")}
            onChange={(event) => {
              setExtra(event.target.value);
            }}
            onPressEnter={add}
          />
          <Button onClick={add} disabled={extra.trim() === ""}>
            {t("agent.add")}
          </Button>
        </Space.Compact>
        {estimate === undefined ? null : (
          <Typography.Text type="secondary" data-agent-estimate="">
            {t("agent.estimate", {
              count: String(estimate.messages),
              typical: formatCkb(estimate.typicalShannons),
              max: formatCkb(estimate.maxShannons),
            })}
          </Typography.Text>
        )}
        <Flex gap={8} wrap>
          <Button
            type="primary"
            size="large"
            disabled={picked.length === 0}
            onClick={() => {
              agent.write(picked);
            }}
          >
            {estimate === undefined
              ? t("agent.write")
              : t("agent.writeUpTo", { max: formatCkb(estimate.maxShannons) })}
          </Button>
          <Button size="large" onClick={agent.reset}>
            {t("agent.startOver")}
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}

function AgentProgress(props: {
  readonly agent: PageAgent;
  readonly state: AgentState;
}): JSX.Element {
  const { t } = useI18n();
  const { agent, state } = props;
  const file = agentDocument(state);
  const percent =
    state.budgetShannons === 0n
      ? 0
      : Math.min(100, Number((state.spentShannons * 100n) / state.budgetShannons));
  const isRunning = state.phase === "running";
  return (
    <Flex vertical gap={16}>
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
          <Progress percent={percent} showInfo={false} size="small" />
        </div>
      </Card>
      {state.stopReason === undefined ? null : (
        <Alert
          type={state.stopReason === "done" ? "success" : "warning"}
          showIcon
          data-stop={state.stopReason}
          title={t(STOP_KEYS[state.stopReason])}
        />
      )}
      <AskMoreCard agent={agent} state={state} />
      <ResumeCard agent={agent} />
      {file === undefined ? null : (
        <Card className={classNames(styles.card)} data-agent-file="">
          <Flex align="center" justify="space-between" gap={12} wrap>
            <div>
              <Typography.Text strong>{file.title}</Typography.Text>
              <br />
              <Typography.Text type="secondary">{t("agent.fileReady")}</Typography.Text>
            </div>
            <DocumentDownloads title={file.title} markdown={file.markdown} />
          </Flex>
        </Card>
      )}
      <Steps
        orientation="vertical"
        size="small"
        items={state.steps.map((step, index) => ({
          key: `${String(index)}-${step.title}`,
          title: step.title,
          status: STEP_STATUS[step.status],
          icon: <StepIcon status={STEP_STATUS[step.status]} />,
          content: <StepDetail step={step} />,
        }))}
      />
      <Flex gap={8} wrap>
        {isRunning ? (
          <Button
            danger
            disabled={agent.isStopping()}
            onClick={() => {
              agent.stop();
            }}
          >
            {t(agent.isStopping() ? "agent.stopping" : "agent.stopButton")}
          </Button>
        ) : (
          <Button type="primary" onClick={agent.reset}>
            {t("agent.newDocument")}
          </Button>
        )}
      </Flex>
    </Flex>
  );
}

/** The run waits: the next step needs more than was approved. Says how much, and asks. */
function AskMoreCard(props: {
  readonly agent: PageAgent;
  readonly state: AgentState;
}): JSX.Element | null {
  const { t } = useI18n();
  const { agent, state } = props;
  const offered = agent.offered();
  if (state.waitingFor === undefined || offered === undefined) return null;
  return (
    <Card size="small" className={classNames(styles.card, styles.waiting)} data-waiting="more">
      <Flex vertical gap={12}>
        <Typography.Text strong>{t("build.more.title")}</Typography.Text>
        <Typography.Text type="secondary">
          {t("agent.more.body", { needed: formatCkb(state.waitingFor.neededShannons) })}
        </Typography.Text>
        <Flex gap={8} wrap>
          <Button
            type="primary"
            onClick={() => {
              agent.answer(true);
            }}
          >
            {t("build.more.yes", { max: formatCkb(offered) })}
          </Button>
          <Button
            onClick={() => {
              agent.answer(false);
            }}
          >
            {t("build.more.no")}
          </Button>
        </Flex>
      </Flex>
    </Card>
  );
}

/** A stopped run with parts left: what they should cost, and a button to write them. */
function ResumeCard({ agent }: { readonly agent: PageAgent }): JSX.Element | null {
  const { t } = useI18n();
  const left = agent.remaining();
  const sections = left.filter((title) => title !== FINAL_TITLE).length;
  const estimate = left.length === 0 ? undefined : agent.estimate(sections);
  if (estimate === undefined) return null;
  return (
    <Card size="small" className={classNames(styles.card, styles.waiting)} data-resume="">
      <Flex vertical gap={12}>
        <Typography.Text strong>
          {t("agent.resume.title", { count: String(left.length) })}
        </Typography.Text>
        <Typography.Text type="secondary">
          {t("agent.resume.body", {
            typical: formatCkb(estimate.typicalShannons),
            max: formatCkb(estimate.maxShannons),
          })}
        </Typography.Text>
        <div>
          <Button
            type="primary"
            onClick={() => {
              agent.resume();
            }}
          >
            {t("agent.resume.yes", { max: formatCkb(estimate.maxShannons) })}
          </Button>
        </div>
      </Flex>
    </Card>
  );
}

function StepDetail({ step }: { readonly step: AgentStep }): JSX.Element {
  const { t } = useI18n();
  return (
    <Flex vertical gap={4}>
      <Typography.Text type="secondary">{t(STATUS_KEYS[step.status])}</Typography.Text>
      {step.status === "done" ? (
        <Typography.Text type="secondary">
          {t("agent.paidBy", { model: step.model ?? "", cost: formatCkb(step.costShannons) })}
        </Typography.Text>
      ) : step.detail === undefined ? null : (
        <Typography.Text type="secondary">
          {t("agent.detail", { detail: step.detail, cost: formatCkb(step.costShannons) })}
        </Typography.Text>
      )}
    </Flex>
  );
}

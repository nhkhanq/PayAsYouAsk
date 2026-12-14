import { Bubble, Sender } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Collapse,
  Flex,
  Input,
  InputNumber,
  Progress,
  Space,
  Steps,
  Typography,
} from "antd";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import {
  AGENT_GOAL_MAX_LENGTH,
  AGENT_MAX_STEPS,
  agentDocument,
  type AgentState,
  type AgentStep,
  type AgentStepStatus,
  type AgentStopReason,
} from "#src/agent/agent-run.ts";
import { getPageAgent, usePageAgentState, type PageAgent } from "#src/agent/page-agent.ts";
import type { ChatSession } from "#src/chat/chat-session.ts";
import { getPageChatSession, useHasPending } from "#src/chat/use-chat-session.ts";
import { classNames } from "#src/class-names.ts";
import { DocumentDownloads } from "#src/components/document-downloads.tsx";
import { LogoMark } from "#src/components/logo.tsx";
import { PageHeader } from "#src/components/page-header.tsx";
import { PendingNotice } from "#src/components/pending-notice.tsx";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { useNodeStatus } from "#src/node/use-node-status.ts";
import styles from "#src/screens/agent-screen.module.css";

const SHANNONS_PER_CKB = 100_000_000n;
const BUDGET_DEFAULT_CKB = 30;
const STEP_CAP_DEFAULT_CKB = 10;
const CKB_MAX = 1000;
const BUDGET_PANEL = "budget";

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
  "plan-unreadable": "agent.stop.planUnreadable",
};

const toShannons = (ckb: number | null): bigint | undefined =>
  ckb === null || !Number.isInteger(ckb) || ckb < 1 || ckb > CKB_MAX
    ? undefined
    : BigInt(ckb) * SHANNONS_PER_CKB;

export function AgentScreen({
  agent,
  session,
}: { readonly agent?: PageAgent; readonly session?: ChatSession } = {}): JSX.Element {
  const { t } = useI18n();
  const status = useNodeStatus();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("agent.title"), brand: BRAND_NAME });
  }, [t]);

  if ("unsupported" in status) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("agent.title")} lead={t("agent.lead")} />
        <Alert type="info" showIcon data-state="unsupported" title={t("agent.needsWallet")} />
      </section>
    );
  }
  const isReady = "phase" in status && status.phase === "ready";
  // A run is paid through the page's session; a test gives an agent and, if it likes, a session.
  const paidThrough = session ?? (agent === undefined ? getPageChatSession() : undefined);
  return <AgentRunner agent={agent ?? getPageAgent()} isReady={isReady} session={paidThrough} />;
}

function AgentRunner(props: {
  readonly agent: PageAgent;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { agent, isReady, session } = props;
  const state = usePageAgentState(agent);

  return (
    <section className={styles.screen}>
      <PageHeader title={t("agent.title")} lead={t("agent.lead")} />
      {state === undefined ? (
        <GoalForm agent={agent} isReady={isReady} session={session} />
      ) : (
        <AgentThread agent={agent} state={state} />
      )}
    </section>
  );
}

function GoalForm(props: {
  readonly agent: PageAgent;
  readonly isReady: boolean;
  readonly session: ChatSession | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const hasPending = useHasPending(props.session);
  const [goal, setGoal] = useState("");
  const [budget, setBudget] = useState<number | null>(BUDGET_DEFAULT_CKB);
  const [stepCap, setStepCap] = useState<number | null>(STEP_CAP_DEFAULT_CKB);
  const budgetShannons = toShannons(budget);
  const stepCapShannons = toShannons(stepCap);
  const canStart =
    props.isReady &&
    !hasPending &&
    goal.trim() !== "" &&
    budgetShannons !== undefined &&
    stepCapShannons !== undefined;

  const start = (): void => {
    if (!canStart) return;
    props.agent.plan({
      goal: goal.trim().slice(0, AGENT_GOAL_MAX_LENGTH),
      output: "document",
      budgetShannons,
      stepCapShannons,
    });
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
      <Collapse
        ghost
        size="small"
        items={[
          {
            key: BUDGET_PANEL,
            label: t("agent.budgetTitle"),
            children: (
              <Flex vertical gap={12}>
                <Flex gap={16} wrap>
                  <label className={styles.field}>
                    <span>{t("agent.budget")}</span>
                    <InputNumber
                      min={1}
                      max={CKB_MAX}
                      precision={0}
                      value={budget}
                      onChange={setBudget}
                    />
                  </label>
                  <label className={styles.field}>
                    <span>{t("agent.stepCap")}</span>
                    <InputNumber
                      min={1}
                      max={CKB_MAX}
                      precision={0}
                      value={stepCap}
                      onChange={setStepCap}
                    />
                  </label>
                </Flex>
                <Typography.Text type="secondary">{t("agent.rules")}</Typography.Text>
              </Flex>
            ),
          },
        ]}
      />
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
        <Typography.Text type="secondary" data-agent-estimate="">
          {t("agent.estimate", {
            count: String(picked.length + 1),
            cap: formatCkb(state.stepCapShannons),
            budget: formatCkb(state.budgetShannons - state.spentShannons),
          })}
        </Typography.Text>
        <Flex gap={8} wrap>
          <Button
            type="primary"
            size="large"
            disabled={picked.length === 0}
            onClick={() => {
              agent.write(picked);
            }}
          >
            {t("agent.write")}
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

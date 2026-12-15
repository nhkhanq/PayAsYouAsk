import { Bubble, Sender } from "@ant-design/x";
import { formatCkb } from "@payasyouask/core";
import { Alert, Button, Card, Collapse, Flex, Progress, Steps, Typography } from "antd";
import { type JSX, useState } from "react";
import type { AgentStepStatus } from "#src/features/agent/agent-run.ts";
import { BUILD_REQUEST_MAX_LENGTH } from "#src/features/app-builder/build-prompts.ts";
import {
  type BuildState,
  type BuildStep,
  type BuildStopReason,
  estimateBuild,
  filesLeft,
  MAX_FIX_STEPS,
} from "#src/features/app-builder/build-agent.ts";
import type { BuilderView, PageBuilder } from "#src/features/app-builder/page-builder.ts";
import { baseModelOf, type ChatQuote } from "#src/shared/api/service-client.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { LogoMark } from "#src/shared/ui/logo.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/app-builder/ui/build-screen.module.css";
import { StepIcon } from "#src/shared/ui/step-icon.tsx";
import { PROBLEMS_PANEL } from "#src/features/app-builder/ui/app-workspace.tsx";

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

export const totalOf = (quote: ChatQuote): bigint => quote.priceShannons + quote.feeShannons;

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

export function RunPanel(props: {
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

export function runningStepTitle(
  t: ReturnType<typeof useI18n>["t"],
  state: BuildState,
): string | undefined {
  if (state.phase !== "running") return undefined;
  if (state.isChecking === true) return t("build.checking");
  const step = state.steps.at(-1);
  return step?.status === "running" ? stepTitle(t, step) : t("build.thinking");
}

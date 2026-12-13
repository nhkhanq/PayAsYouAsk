import { formatCkb } from "@payasyouask/core";
import { useEffect, useId, useState } from "react";
import type { JSX } from "react";
import {
  AGENT_GOAL_MAX_LENGTH,
  agentDocument,
  type AgentOutput,
  type AgentState,
  type AgentStep,
  type AgentStepStatus,
  type AgentStopReason,
} from "#src/agent/agent-run.ts";
import { getPageAgent, usePageAgentState, type PageAgent } from "#src/agent/page-agent.ts";
import { DocumentDownloads } from "#src/components/document-downloads.tsx";
import { PageHeader } from "#src/components/page-header.tsx";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { useNodeStatus } from "#src/node/use-node-status.ts";
import styles from "#src/screens/agent-screen.module.css";

const SHANNONS_PER_CKB = 100_000_000n;
const BUDGET_DEFAULT_CKB = "30";
const STEP_CAP_DEFAULT_CKB = "10";
const CKB_MAX = 1000;

const STATUS_KEYS: Readonly<Record<AgentStepStatus, MessageKey>> = {
  waiting: "agent.status.waiting",
  running: "agent.status.running",
  done: "agent.status.done",
  "not-charged": "agent.status.notCharged",
  unknown: "agent.status.unknown",
};

const OUTPUTS: readonly AgentOutput[] = ["document", "answer"];

const OUTPUT_KEYS: Readonly<
  Record<AgentOutput, { readonly name: MessageKey; readonly hint: MessageKey }>
> = {
  document: { name: "agent.output.document", hint: "agent.output.documentHint" },
  answer: { name: "agent.output.answer", hint: "agent.output.answerHint" },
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

function ckbToShannons(text: string): bigint | undefined {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1 || value > CKB_MAX) return undefined;
  return BigInt(value) * SHANNONS_PER_CKB;
}

export function AgentScreen({ agent }: { readonly agent?: PageAgent } = {}): JSX.Element {
  const { t } = useI18n();
  const status = useNodeStatus();

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("agent.title"), brand: BRAND_NAME });
  }, [t]);

  if ("unsupported" in status) {
    return (
      <section className={styles.screen}>
        <PageHeader title={t("agent.title")} lead={t("agent.lead")} icon="bolt" />
        <p className={styles.note} data-state="unsupported">
          {t("agent.needsWallet")}
        </p>
      </section>
    );
  }
  const isReady = "phase" in status && status.phase === "ready";
  return <AgentRunner agent={agent ?? getPageAgent()} isReady={isReady} />;
}

function AgentRunner(props: { readonly agent: PageAgent; readonly isReady: boolean }): JSX.Element {
  const { t } = useI18n();
  const { agent, isReady } = props;
  const state = usePageAgentState(agent);
  const id = useId();
  const [goal, setGoal] = useState("");
  const [budget, setBudget] = useState(BUDGET_DEFAULT_CKB);
  const [stepCap, setStepCap] = useState(STEP_CAP_DEFAULT_CKB);
  const [output, setOutput] = useState<AgentOutput>("document");
  const isRunning = state?.phase === "running";
  const budgetShannons = ckbToShannons(budget);
  const stepCapShannons = ckbToShannons(stepCap);
  const canStart =
    isReady &&
    !isRunning &&
    goal.trim() !== "" &&
    budgetShannons !== undefined &&
    stepCapShannons !== undefined;

  return (
    <section className={styles.screen}>
      <PageHeader title={t("agent.title")} lead={t("agent.lead")} icon="bolt" />
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!canStart) return;
          agent.start({ goal: goal.trim(), output, budgetShannons, stepCapShannons });
        }}
      >
        <label className={styles.field} htmlFor={`${id}-goal`}>
          <span className={styles.label}>{t("agent.goal")}</span>
          <textarea
            id={`${id}-goal`}
            className={styles.textarea}
            value={goal}
            maxLength={AGENT_GOAL_MAX_LENGTH}
            placeholder={t("agent.goalPlaceholder")}
            disabled={isRunning}
            onChange={(event) => {
              setGoal(event.target.value);
            }}
          />
        </label>
        <fieldset className={styles.outputs} disabled={isRunning}>
          <legend className={styles.label}>{t("agent.output")}</legend>
          {OUTPUTS.map((option) => (
            <label key={option} className={styles.output} data-checked={output === option}>
              <input
                type="radio"
                name={`${id}-output`}
                value={option}
                checked={output === option}
                onChange={() => {
                  setOutput(option);
                }}
              />
              <span className={styles.outputName}>{t(OUTPUT_KEYS[option].name)}</span>
              <span className={styles.outputHint}>{t(OUTPUT_KEYS[option].hint)}</span>
            </label>
          ))}
        </fieldset>
        <div className={styles.row}>
          <label className={styles.field} htmlFor={`${id}-budget`}>
            <span className={styles.label}>{t("agent.budget")}</span>
            <input
              id={`${id}-budget`}
              className={styles.input}
              type="number"
              inputMode="numeric"
              min={1}
              max={CKB_MAX}
              value={budget}
              disabled={isRunning}
              onChange={(event) => {
                setBudget(event.target.value);
              }}
            />
          </label>
          <label className={styles.field} htmlFor={`${id}-cap`}>
            <span className={styles.label}>{t("agent.stepCap")}</span>
            <input
              id={`${id}-cap`}
              className={styles.input}
              type="number"
              inputMode="numeric"
              min={1}
              max={CKB_MAX}
              value={stepCap}
              disabled={isRunning}
              onChange={(event) => {
                setStepCap(event.target.value);
              }}
            />
          </label>
        </div>
        <p className={styles.note}>{t(isReady ? "agent.rules" : "agent.waitingForWallet")}</p>
        <div className={styles.actions}>
          {isRunning ? (
            <button
              type="button"
              className={styles.stop}
              disabled={agent.isStopping()}
              onClick={() => {
                agent.stop();
              }}
            >
              {t(agent.isStopping() ? "agent.stopping" : "agent.stopButton")}
            </button>
          ) : (
            <button type="submit" className={styles.button} disabled={!canStart}>
              {t("agent.start")}
            </button>
          )}
        </div>
      </form>
      {state === undefined ? null : <AgentProgress state={state} />}
    </section>
  );
}

function AgentProgress({ state }: { readonly state: AgentState }): JSX.Element {
  const { t } = useI18n();
  const file = agentDocument(state);
  const percent =
    state.budgetShannons === 0n
      ? 0
      : Math.min(100, Number((state.spentShannons * 100n) / state.budgetShannons));
  return (
    <>
      <div className={styles.meter} role="status" data-phase={state.phase}>
        <div className={styles.meterHead}>
          <span>{t("agent.spent", { spent: formatCkb(state.spentShannons) })}</span>
          <span>{t("agent.ofBudget", { budget: formatCkb(state.budgetShannons) })}</span>
        </div>
        <div className={styles.bar} aria-hidden="true">
          <div className={styles.fill} style={{ width: `${String(percent)}%` }} />
        </div>
        {state.stopReason === undefined ? null : (
          <p className={styles.meta} data-stop={state.stopReason}>
            {t(STOP_KEYS[state.stopReason])}
          </p>
        )}
      </div>
      {file === undefined ? null : (
        <div className={styles.file} data-agent-file="">
          <div>
            <p className={styles.fileTitle}>{file.title}</p>
            <p className={styles.meta}>{t("agent.fileReady")}</p>
          </div>
          <DocumentDownloads title={file.title} markdown={file.markdown} />
        </div>
      )}
      <ol className={styles.steps}>
        {state.steps.map((step, index) => (
          <StepItem key={`${String(index)}-${step.title}`} step={step} />
        ))}
      </ol>
    </>
  );
}

function StepItem({ step }: { readonly step: AgentStep }): JSX.Element {
  const { t } = useI18n();
  return (
    <li className={styles.step} data-state={step.status}>
      <div className={styles.stepHead}>
        <span className={styles.stepTitle}>{step.title}</span>
        <span className={styles.chip}>{t(STATUS_KEYS[step.status])}</span>
      </div>
      {step.answer === "" ? null : <p className={styles.answer}>{step.answer}</p>}
      <p className={styles.meta}>
        {step.status === "done"
          ? t("agent.paidBy", { model: step.model ?? "", cost: formatCkb(step.costShannons) })
          : step.detail === undefined
            ? null
            : t("agent.detail", { detail: step.detail, cost: formatCkb(step.costShannons) })}
      </p>
    </li>
  );
}

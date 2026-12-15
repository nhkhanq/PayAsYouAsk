import { Button } from "antd";
import { formatCkb } from "@payasyouask/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { JSX, ReactNode, SubmitEvent } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { formatCkbShort } from "#src/shared/lib/format-ckb-short.ts";
import { Icon } from "#src/shared/ui/icon.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { getNodeRuntime, type NodeRuntime } from "#src/shared/node/node-runtime.ts";
import { pendingVoucher, type PendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import {
  withdrawalOf,
  type SetupRefusalCode,
  type SetupState,
  type SetupStepId,
} from "#src/features/redeem/setup-state.ts";
import type { RedeemSetup } from "#src/features/redeem/redeem-setup.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import { routeHref } from "#src/shared/routes.ts";
import styles from "#src/features/redeem/ui/redeem-screen.module.css";
import { PageHeader } from "#src/shared/ui/page-header.tsx";

export type RedeemServices = {
  readonly setup: RedeemSetup;
  readonly runtime: Pick<NodeRuntime, "getStatus" | "subscribe">;
  readonly pending: PendingVoucher;
};

let pageRedeemServices: RedeemServices | undefined;

// One object per page: effects depend on it, so a new one each render would rerun them.
function pageServices(): RedeemServices {
  pageRedeemServices ??= {
    setup: getPageRedeemSetup(),
    runtime: getNodeRuntime(),
    pending: pendingVoucher,
  };
  return pageRedeemServices;
}

const STEPS: readonly SetupStepId[] = ["code", "transfer", "channel", "ready"];

// A stopped setup still settling: the user may go on with it, or enter a code again later.
const STOPPED_PENDING: ReadonlySet<SetupRefusalCode> = new Set<SetupRefusalCode>([
  "SETUP_STOPPED_OPEN_PENDING",
  "SETUP_STOPPED_TRANSFER_PENDING",
]);

// Refusals whose message says to try the same code again: the field keeps it.
const SAME_CODE_AGAIN: ReadonlySet<SetupRefusalCode> = new Set<SetupRefusalCode>([
  "RESELLER_UNAVAILABLE",
  "RATE_UNAVAILABLE",
  "TRANSFER_UNAVAILABLE",
  "ADDRESS_INVALID",
  "SETUP_INTERRUPTED",
  "SETUP_STOPPED_TRANSFER_PENDING",
]);

type StepStatus = "done" | "current" | "waiting" | "stopped";

const STEP_CLASSES: Readonly<Record<StepStatus, string | undefined>> = {
  done: styles.stepDone,
  current: styles.stepCurrent,
  waiting: styles.stepWaiting,
  stopped: styles.stepStopped,
};

function stepStatus(state: SetupState, step: SetupStepId): StepStatus {
  if (state.kind === "ready") return "done";
  if (!("step" in state)) return "waiting";
  const current = STEPS.indexOf(state.step);
  const index = STEPS.indexOf(step);
  if (index < current) return "done";
  if (index > current) return "waiting";
  return state.kind === "refused" ? "stopped" : "current";
}

function formField(form: HTMLFormElement, name: string): string {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

type Tone = "paid" | "refused" | "unknown" | "pending";

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.made,
  refused: styles.refused,
  unknown: styles.unknown,
  pending: styles.pending,
};

function Result(props: {
  readonly tone: Tone;
  readonly "data-state": string;
  readonly "data-code"?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const isAlert = props.tone === "refused" || props.tone === "unknown";
  return (
    <div
      className={classNames(styles.result, TONE_CLASSES[props.tone])}
      data-state={props["data-state"]}
      data-code={props["data-code"]}
      role={isAlert ? "alert" : "status"}
    >
      {props.children}
    </div>
  );
}

const IDLE: SetupState = { kind: "idle" };

export function RedeemScreen({
  services = pageServices(),
}: { readonly services?: RedeemServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { setup, runtime, pending } = services;
  const setupState = useRedeemSetupState(setup);
  // A withdrawal of part of the channel runs through the same setup; it is shown in the wallet.
  const isWithdrawal = withdrawalOf(setupState) !== undefined;
  const isWithdrawing =
    isWithdrawal && (setupState.kind === "working" || setupState.kind === "unknown");
  const state: SetupState = isWithdrawal ? IDLE : setupState;
  const status = useSyncExternalStore(runtime.subscribe, runtime.getStatus, runtime.getStatus);
  const codeInput = useRef<HTMLInputElement | null>(null);
  const prefill = useRef<string | undefined>(undefined);
  // In memory only, for as long as the screen is shown; never saved.
  const submitted = useRef<string | undefined>(undefined);
  const isSameCodeAgain =
    state.kind === "refused" && state.step === "code" && SAME_CODE_AGAIN.has(state.code);

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("redeem.title"), brand: BRAND_NAME });
  }, [t]);

  // Taken in an effect, not during render, so the code is read once whatever React reruns; kept
  // for a form that appears later, such as after saved progress was read.
  useEffect(() => {
    const code = pending.take();
    if (code === undefined) return;
    prefill.current = code;
    if (codeInput.current !== null) codeInput.current.value = code;
  }, [pending]);

  useEffect(() => {
    void setup.resume();
  }, [setup]);

  const isFormShown =
    (state.kind === "idle" && !isWithdrawing) ||
    state.kind === "ready" ||
    (state.kind === "refused" && (state.next === "form" || STOPPED_PENDING.has(state.code)));
  const isSetupShown = state.kind !== "idle" && state.kind !== "loading";
  const isRunning = state.kind === "working" || state.kind === "unknown";
  const isPaused = isRunning && "phase" in status && status.phase === "paused";

  return (
    <section className={styles.screen}>
      <PageHeader title={t("redeem.title")} lead={t("redeem.lead")} hasBackToWallet />
      {isWithdrawing && (
        <Result tone="pending" data-state="withdrawing">
          <p className={styles.resultText}>{t("redeem.withdrawing")}</p>
        </Result>
      )}
      {isSetupShown && <Steps state={state} />}
      <SetupResult state={state} setup={setup} />
      {isPaused && (
        <Result tone="pending" data-state="paused">
          <p className={styles.resultText}>{t("redeem.paused")}</p>
        </Result>
      )}
      {(isRunning || (state.kind === "refused" && state.step !== "code")) && (
        <p>
          <Button type="link" href={routeHref("chat")}>
            {t("redeem.chatLink")}
          </Button>
        </p>
      )}
      {isFormShown && (
        <form
          className={styles.form}
          onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
            event.preventDefault();
            const code = formField(event.currentTarget, "code");
            submitted.current = code;
            void setup.start(code);
          }}
        >
          <label className={styles.label} htmlFor="redeem-voucher-code">
            {t("redeem.codeLabel")}
          </label>
          <input
            ref={(input) => {
              codeInput.current = input;
              const kept = isSameCodeAgain ? submitted.current : prefill.current;
              if (input !== null && input.value === "" && kept !== undefined) {
                input.value = kept;
              }
            }}
            className={styles.code}
            id="redeem-voucher-code"
            name="code"
            placeholder={t("redeem.codePlaceholder")}
            autoComplete="off"
            spellCheck={false}
            translate="no"
            required
          />
          <Button type="primary" htmlType="submit">
            {t("redeem.submit")}
            <Icon name="arrowRight" size={18} />
          </Button>
        </form>
      )}
    </section>
  );
}

function Steps({ state }: { readonly state: SetupState }): JSX.Element {
  const { t } = useI18n();
  return (
    <ol className={styles.steps} aria-label={t("redeem.stepsLabel")}>
      {STEPS.map((step) => {
        const status = stepStatus(state, step);
        return (
          <li
            key={step}
            className={classNames(styles.step, STEP_CLASSES[status])}
            data-step={step}
            data-step-status={status}
            aria-current={status === "current" ? "step" : undefined}
          >
            <span className={styles.marker} aria-hidden="true">
              {status === "done" && <Icon name="check" size={14} />}
            </span>
            <div className={styles.stepBody}>
              <p className={styles.stepHeading}>
                <span className={styles.stepTitle}>{t(`redeem.step.${step}.title`)}</span>
                <span className={styles.stepStatus}>{t(`redeem.stepStatus.${status}`)}</span>
              </p>
              <p>{t(`redeem.step.${step}.detail`)}</p>
              <p className={styles.note}>{t(`redeem.step.${step}.estimate`)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function workingMessage(state: Extract<SetupState, { kind: "working" }>): MessageKey {
  if (state.isWaitingForNode) return "redeem.waitingForNode";
  switch (state.step) {
    case "code":
      return "redeem.working.code";
    case "transfer":
      return "redeem.working.transfer";
    case "channel":
    case "ready":
      return "redeem.working.channel";
  }
}

function SetupResult(props: {
  readonly state: SetupState;
  readonly setup: RedeemSetup;
}): JSX.Element | null {
  const { state, setup } = props;
  const { t } = useI18n();
  const transfer = "transfer" in state ? state.transfer : undefined;
  const onItsWay = transfer !== undefined && (
    <p className={styles.resultText} data-amount="on-its-way">
      {t("redeem.onItsWay", { amount: formatCkb(transfer.amountShannons) })}
    </p>
  );
  const simulated = transfer?.isRateSimulated === true && (
    <p className={styles.note}>{t("redeem.rateSimulated")}</p>
  );
  switch (state.kind) {
    case "idle":
      return null;
    case "loading":
      return (
        <Result tone="pending" data-state="loading">
          <p className={styles.resultText}>{t("redeem.loading")}</p>
        </Result>
      );
    case "working":
      return (
        <Result tone="pending" data-state="working">
          <p className={styles.resultText}>{t(workingMessage(state))}</p>
          {onItsWay}
          {simulated}
        </Result>
      );
    case "unknown":
      return (
        <Result tone="unknown" data-state={`${state.step}-unknown`}>
          <p className={styles.resultText}>{t(`redeem.${state.step}-unknown`)}</p>
          {onItsWay}
          {simulated}
          <p className={styles.note}>{t("redeem.discardNote")}</p>
          <Button
            type="primary"
            data-action="discard"
            onClick={() => {
              void setup.discard();
            }}
          >
            {t("redeem.discard")}
          </Button>
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          <p className={styles.resultText}>{t(`redeem.${state.code}`)}</p>
          {state.next === "retry" && (
            <Button
              type="primary"
              data-action="retry"
              onClick={() => {
                void setup.retry();
              }}
            >
              {STOPPED_PENDING.has(state.code) ? t("redeem.goOnWithStopped") : t("redeem.retry")}
            </Button>
          )}
          {state.canDiscard && (
            <>
              <p className={styles.note}>{t("redeem.discardNote")}</p>
              <Button
                type="primary"
                data-action="discard"
                onClick={() => {
                  void setup.discard();
                }}
              >
                {t("redeem.discard")}
              </Button>
            </>
          )}
        </Result>
      );
    case "ready":
      return (
        <Result tone="paid" data-state="ready">
          <p className={styles.resultText} data-amount="in-your-channel">
            {state.balanceShannons === undefined
              ? t("redeem.readyNoAmount")
              : t("redeem.ready", { amount: formatCkbShort(state.balanceShannons) })}
          </p>
          <p className={styles.note} data-deposit-note="">
            {t("redeem.depositNote")}
          </p>
          {simulated}
        </Result>
      );
  }
}

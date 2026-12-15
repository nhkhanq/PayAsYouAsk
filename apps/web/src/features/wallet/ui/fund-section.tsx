import { Button, Input } from "antd";
import { formatCkb, ONE_WAY_CHANNEL_RESERVE_SHANNONS, SHANNONS_PER_CKB } from "@payasyouask/core";
import { type JSX, type SubmitEvent, useEffect, useState } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import {
  type FundFromJoyIdDeps,
  type FundingSession,
  type FundOutcome,
  prepareFunding,
  resumeFunding,
} from "#src/features/wallet/fund-from-joyid.ts";
import { FreeCoins } from "#src/features/wallet/ui/free-coins.tsx";
import { formField, Result } from "#src/features/wallet/ui/result.tsx";

type FundState =
  | { readonly kind: "idle" | "opening" | "confirming" | "error" }
  | { readonly kind: "awaiting"; readonly session: FundingSession; readonly isBlocked: boolean }
  | { readonly kind: "outcome"; readonly outcome: FundOutcome };

const WHOLE_CKB_PATTERN = /^[1-9][0-9]{0,11}$/;

function waitMs(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("the wait was aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

export function FundSection({
  funding,
  delayMs,
}: {
  readonly funding: FundFromJoyIdDeps | undefined;
  readonly delayMs: number;
}): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<FundState>({ kind: "idle" });

  // "We can't confirm yet" is checked again, never opened or submitted a second time.
  useEffect(() => {
    if (funding === undefined || state.kind !== "outcome") return;
    const { outcome } = state;
    if (outcome.kind !== "unconfirmed") return;
    const controller = new AbortController();
    waitMs(delayMs, controller.signal)
      .then(() => resumeFunding(funding, outcome, controller.signal))
      .then((next) => {
        if (!controller.signal.aborted) setState({ kind: "outcome", outcome: next });
      })
      .catch(() => {
        // Ended by unmount, or a read that failed: the timeout message stays.
      });
    return () => {
      controller.abort();
    };
  }, [funding, state, delayMs]);

  if (funding === undefined) {
    return (
      <section className={styles.section} aria-labelledby="fund-title">
        <h2 className={styles.sectionTitle} id="fund-title">
          {t("fund.title")}
        </h2>
        <Result tone="refused" data-state="fund-unavailable" data-code="FUND_UNAVAILABLE">
          {t("fund.FUND_UNAVAILABLE")}
        </Result>
      </section>
    );
  }
  const deps = funding;

  function run(step: Promise<FundOutcome>, session?: FundingSession): void {
    step
      .then((outcome) => {
        const isBlocked = outcome.kind === "refused" && outcome.code === "JOYID_POPUP_BLOCKED";
        if (session !== undefined && isBlocked) setState({ kind: "awaiting", session, isBlocked });
        else if (outcome.kind === "connect-cancelled") setState({ kind: "idle" });
        else setState({ kind: "outcome", outcome });
      })
      .catch(() => {
        // Converted to a message: a throw is a definite refusal, or comes before any submit.
        setState({ kind: "error" });
      });
  }

  function start(form: HTMLFormElement): void {
    const amount = formField(form, "amount").trim();
    // The amount typed is what the user can spend; the channel's reserve is added on top.
    const fundingShannons = WHOLE_CKB_PATTERN.test(amount)
      ? BigInt(amount) * SHANNONS_PER_CKB + ONE_WAY_CHANNEL_RESERVE_SHANNONS
      : 0n;
    setState({ kind: "opening" });
    prepareFunding(deps, fundingShannons)
      .then((prepared) => {
        if (prepared.kind === "awaiting-signature") {
          prepared.session.watch((update) => {
            setState(
              update.stage === "confirming"
                ? { kind: "confirming" }
                : { kind: "outcome", outcome: update.outcome },
            );
          });
          setState({ kind: "awaiting", session: prepared.session, isBlocked: false });
        } else run(Promise.resolve(prepared));
      })
      .catch(() => {
        // Converted to a message: every throw comes before a funding transaction was signed.
        setState({ kind: "error" });
      });
  }

  const isBusy =
    state.kind === "opening" || state.kind === "awaiting" || state.kind === "confirming";
  const minimumSpend = (deps.reseller?.minFundingShannons ?? 0n) - ONE_WAY_CHANNEL_RESERVE_SHANNONS;
  const minimum = formatCkb(
    minimumSpend > SHANNONS_PER_CKB ? minimumSpend : SHANNONS_PER_CKB,
  ).replace(/ CKB$/, "");

  return (
    <section className={styles.section} aria-labelledby="fund-title">
      <h2 className={styles.sectionTitle} id="fund-title">
        {t("fund.title")}
      </h2>
      <p className={styles.note}>{t("fund.lead")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          if (!isBusy) start(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="fund-amount">
          {t("fund.amount")}
        </label>
        <Input
          id="fund-amount"
          name="amount"
          inputMode="numeric"
          autoComplete="off"
          aria-describedby="fund-reserve-note"
          required
        />
        <p className={styles.note} id="fund-reserve-note">
          {t("fund.reserveNote")}
        </p>
        <Button type="primary" htmlType="submit" disabled={isBusy}>
          {t("fund.submit")}
        </Button>
      </form>
      {state.kind === "opening" && (
        <Result tone="pending" data-state="fund-opening">
          {t("fund.opening")}
        </Result>
      )}
      {state.kind === "awaiting" && (
        <>
          <Result tone="pending" data-state="fund-awaiting">
            {t("fund.waitingSignature")}
          </Result>
          {state.isBlocked && (
            <Result tone="refused" data-state="refused" data-code="JOYID_POPUP_BLOCKED">
              {t("fund.JOYID_POPUP_BLOCKED")}
            </Result>
          )}
          <Button
            type="primary"
            data-action="fund-sign"
            onClick={() => {
              run(state.session.sign(), state.session);
            }}
          >
            {t("fund.sign")}
          </Button>
          <Button
            data-action="fund-cancel"
            onClick={() => {
              run(state.session.cancel());
            }}
          >
            {t("fund.cancel")}
          </Button>
        </>
      )}
      {state.kind === "confirming" && (
        <Result tone="pending" data-state="fund-confirming">
          {t("fund.confirming")}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
      {state.kind === "outcome" && <FundResult outcome={state.outcome} minimum={minimum} />}
      {state.kind === "outcome" &&
        state.outcome.kind === "refused" &&
        state.outcome.code === "FUND_WALLET_CELLS_HELD" && <FreeCoins funding={deps} />}
    </section>
  );
}

function FundResult(props: {
  readonly outcome: FundOutcome;
  readonly minimum: string;
}): JSX.Element | null {
  const { t } = useI18n();
  const { outcome } = props;
  switch (outcome.kind) {
    case "connect-cancelled":
      return null;
    case "funded":
      return (
        <Result tone="paid" data-state="fund-ready">
          {t("fund.ready", {
            amount: formatCkb(outcome.channel.local_balance).replace(/ CKB$/, ""),
          })}
        </Result>
      );
    case "not-funded":
      return (
        <Result tone="refused" data-state="fund-not-funded">
          {t("fund.notFunded")}
        </Result>
      );
    case "unconfirmed":
      return (
        <Result tone="unknown" data-state="fund-timeout">
          {t("fund.timeout")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={outcome.code}>
          {t(`fund.${outcome.code}`, { amount: props.minimum })}
        </Result>
      );
  }
}

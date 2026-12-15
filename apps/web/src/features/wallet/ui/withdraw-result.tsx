import { Button } from "antd";
import { formatCkb } from "@payasyouask/core";
import type { JSX } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import type { RedeemSetup } from "#src/features/redeem/redeem-setup.ts";
import { type SetupState, withdrawalOf } from "#src/features/redeem/setup-state.ts";
import type { SweepOutcome, SweepRefusalCode } from "#src/features/wallet/sweep.ts";
import type { AddressRefusalCode } from "#src/features/wallet/withdraw-address.ts";
import type { WithdrawalResult } from "#src/features/wallet/withdraw.ts";
import { Result, shortAddress, type Tone } from "#src/features/wallet/ui/result.tsx";
import type { SweepState, WithdrawState } from "#src/features/wallet/ui/withdraw-section.tsx";

const WITHDRAW_TONES: Readonly<Record<WithdrawalResult["outcome"], Tone>> = {
  reached: "paid",
  failed: "refused",
  timeout: "unknown",
};

// Where a withdrawal of part of the channel stands; nothing while no such withdrawal is shown.
export function PartResult(props: {
  readonly state: SetupState;
  readonly setup: RedeemSetup;
}): JSX.Element | null {
  const { state, setup } = props;
  const { t } = useI18n();
  const view = withdrawalOf(state);
  if (view === undefined) return null;
  const { amountShannons, address, phase, sendTxHash } = view;
  const amount = formatCkb(amountShannons);
  switch (state.kind) {
    case "idle":
    case "loading":
      return null;
    case "working":
      return (
        <Result tone="pending" data-state={`part-${phase}`}>
          {t(`withdraw.part.${phase}`, { amount })}
        </Result>
      );
    case "unknown":
      return (
        <Result tone="unknown" data-state="part-unknown">
          {t("withdraw.part.unknown")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="part-refused" data-code={state.code}>
          {t(`redeem.${state.code}`)}
          {state.next === "retry" && (
            <Button
              data-action="retry-part"
              onClick={() => {
                void setup.retry();
              }}
            >
              {t("withdraw.part.retry")}
            </Button>
          )}
        </Result>
      );
    case "ready":
      return (
        <Result
          tone="paid"
          data-state="part-done"
          {...(sendTxHash === undefined ? {} : { "data-tx": sendTxHash })}
        >
          {t("withdraw.part.done", { amount, address: shortAddress(address) })}
        </Result>
      );
  }
}

export function WithdrawResult({ state }: { readonly state: WithdrawState }): JSX.Element | null {
  const { t } = useI18n();
  switch (state.kind) {
    case "idle":
      return null;
    case "closing":
      return (
        <Result tone="pending" data-state="closing">
          {t("withdraw.closing")}
        </Result>
      );
    case "error":
      return (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(`withdraw.${state.code}`)}
        </Result>
      );
    case "result": {
      const { result } = state;
      return (
        <Result
          tone={WITHDRAW_TONES[result.outcome]}
          data-state={`withdraw-${result.outcome}`}
          {...(result.outcome === "reached" ? { "data-tx": result.closingTxHash } : {})}
        >
          {result.outcome === "reached"
            ? t("withdraw.reached", { address: shortAddress(state.address) })
            : t(`withdraw.${result.outcome}`)}
        </Result>
      );
    }
  }
}

const SWEEP_TONES: Readonly<Record<SweepOutcome["outcome"], Tone>> = {
  reached: "paid",
  failed: "refused",
  timeout: "unknown",
};

export function SweepResult({ state }: { readonly state: SweepState }): JSX.Element | null {
  const { t } = useI18n();
  switch (state.kind) {
    case "idle":
    case "sending":
      return null;
    case "error":
      return (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      );
    case "refused": {
      const key: MessageKey = state.code.startsWith("SWEEP_")
        ? `sweep.${state.code as SweepRefusalCode}`
        : `withdraw.${state.code as AddressRefusalCode}`;
      return (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(key)}
        </Result>
      );
    }
    case "outcome": {
      const { outcome, txHash } = state.outcome;
      return (
        <Result tone={SWEEP_TONES[outcome]} data-state={`sweep-${outcome}`}>
          {t(`sweep.${outcome}`, { txHash })}
        </Result>
      );
    }
  }
}

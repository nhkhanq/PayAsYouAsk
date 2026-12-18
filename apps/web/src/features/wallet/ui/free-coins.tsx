import { Button } from "antd";
import { type JSX, useState } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import type { FundFromJoyIdDeps } from "#src/features/wallet/fund-from-joyid.ts";
import {
  freeCoinsDepsOf,
  type FreeOutcome,
  prepareFreeCoins,
} from "#src/features/wallet/free-joyid-coins.ts";
import { Result } from "#src/features/wallet/ui/result.tsx";

type FreeState =
  | { readonly kind: "idle" | "preparing" | "sending" | "error" }
  | { readonly kind: "awaiting"; readonly sign: () => Promise<FreeOutcome> }
  | { readonly kind: "outcome"; readonly outcome: FreeOutcome };

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function FreeCoins({
  funding,
}: {
  readonly funding: FundFromJoyIdDeps;
}): JSX.Element | null {
  const { t } = useI18n();
  const [state, setState] = useState<FreeState>({ kind: "idle" });
  const deps = freeCoinsDepsOf(funding, sleepMs);
  if (deps === undefined) return null;

  const show = (step: Promise<FreeOutcome>): void => {
    step
      .then((outcome) => {
        setState({ kind: "outcome", outcome });
      })
      .catch(() => {
        // Converted to a message: a throw comes before the send, or the send was refused.
        setState({ kind: "error" });
      });
  };
  const isBusy = state.kind === "preparing" || state.kind === "sending";

  return (
    <div className={styles.form} data-state="free-coins">
      {state.kind === "awaiting" ? (
        <Button
          type="primary"
          data-action="free-sign"
          onClick={() => {
            setState({ kind: "sending" });
            show(state.sign());
          }}
        >
          {t("free.sign")}
        </Button>
      ) : (
        <Button
          type="primary"
          data-action="free-coins"
          disabled={isBusy}
          onClick={() => {
            setState({ kind: "preparing" });
            prepareFreeCoins(deps)
              .then((prepared) => {
                if (prepared.kind === "awaiting-signature") {
                  setState({ kind: "awaiting", sign: prepared.sign });
                } else setState({ kind: "outcome", outcome: prepared });
              })
              .catch(() => {
                // Converted to a message: nothing was signed or sent.
                setState({ kind: "error" });
              });
          }}
        >
          {t("free.start")}
        </Button>
      )}
      <p className={styles.note}>{t("free.note")}</p>
      {state.kind === "sending" && (
        <Result tone="pending" data-state="free-sending">
          {t("free.sending")}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
      {state.kind === "outcome" && <FreeResult outcome={state.outcome} />}
    </div>
  );
}

function FreeResult({ outcome }: { readonly outcome: FreeOutcome }): JSX.Element | null {
  const { t } = useI18n();
  switch (outcome.kind) {
    case "connect-cancelled":
      return null;
    case "freed":
      return (
        <Result tone="paid" data-state="free-done">
          {t("free.done")}
        </Result>
      );
    case "sent":
      return (
        <Result tone="unknown" data-state="free-sent">
          {t("free.sent")}
        </Result>
      );
    case "not-sent":
      return (
        <Result tone="refused" data-state="free-not-sent">
          {t("free.notSent")}
        </Result>
      );
    case "refused":
      return (
        <Result tone="refused" data-state="refused" data-code={outcome.code}>
          {t(`free.${outcome.code}`)}
        </Result>
      );
  }
}

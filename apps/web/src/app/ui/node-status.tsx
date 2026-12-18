import { Button } from "antd";
import type { JSX } from "react";
import type { NodePhase, NodeStoppedCode } from "@payasyouask/fiber";
import styles from "#src/app/ui/node-status.module.css";
import { pendingRedeemHref } from "#src/features/gift/gift-link.ts";
import { classNames } from "#src/shared/lib/class-names.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { takeNodeHere, useHandoverState } from "#src/shared/node/node-handover.ts";
import { PAGE_NODE_LOCK_NAME, type NodeStatus as Status } from "#src/shared/node/node-runtime.ts";
import { routeHref } from "#src/shared/routes.ts";

type IconKind = NodePhase | "stopped" | "credit";

// Each state has its own shape as well as its own colour.
const ICON_PATHS: Readonly<Record<IconKind, string>> = {
  starting: "M12 4a8 8 0 1 1-8 8",
  connecting: "M4 9h12l-3-3M20 15H8l3 3",
  ready: "m5 12.5 4.5 4.5L19 7.5",
  paused: "M9 6v12M15 6v12",
  stopped: "M12 4 3 20h18ZM12 10v4M12 17v.5",
  credit: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 11v5M12 8v.5",
};

const PHASE_KEYS: Readonly<Record<NodePhase, MessageKey>> = {
  starting: "node.phase.starting",
  connecting: "node.phase.connecting",
  ready: "node.phase.ready",
  paused: "node.phase.paused",
};

const STOPPED_KEYS: Readonly<Record<NodeStoppedCode, MessageKey>> = {
  NODE_STORAGE_LOST: "node.storageLost",
  NODE_START_TIMEOUT: "node.stopped.startTimeout",
  NODE_START_FAILED: "node.stopped.startFailed",
  NODE_STORE_FAILED: "node.stopped.storeFailed",
  NODE_IN_OTHER_TAB: "node.otherTab",
  NODE_STOPPED: "node.stopped.stopped",
};

const USE_HERE_HELPS: ReadonlySet<NodeStoppedCode> = new Set<NodeStoppedCode>([
  "NODE_IN_OTHER_TAB",
]);

const RELOAD_HELPS: ReadonlySet<NodeStoppedCode> = new Set<NodeStoppedCode>([
  "NODE_START_TIMEOUT",
  "NODE_START_FAILED",
  "NODE_STORE_FAILED",
  "NODE_STOPPED",
]);

function StatusIcon({ variant }: { readonly variant: IconKind }): JSX.Element {
  return (
    <svg
      className={styles.icon}
      data-icon={variant}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[variant]} />
    </svg>
  );
}

// "bar" shows only the small phase pill, "main" only the cards that need the user.
export function NodeStatus({
  status,
  placement,
}: {
  readonly status: Status;
  readonly placement?: "bar" | "main";
}): JSX.Element | null {
  const { t } = useI18n();
  const handover = useHandoverState();
  const isPhase = "phase" in status;
  if ((placement === "bar" && !isPhase) || (placement === "main" && isPhase)) return null;

  if ("unsupported" in status) {
    return (
      <div
        className={styles.card}
        data-node-state="credit"
        role="status"
        aria-label={t("node.status.label")}
      >
        <StatusIcon variant="credit" />
        <div className={styles.text}>
          <p className={styles.title}>{t("node.credit.title")}</p>
          <p>{t("node.credit.body", { brand: BRAND_NAME })}</p>
          <p className={styles.muted}>{t("node.credit.howTo")}</p>
          <p>
            <Button type="link" href={routeHref("credit")}>
              {t("credit.learnMore")}
            </Button>
          </p>
        </div>
      </div>
    );
  }

  if ("stopped" in status && handover !== "none") {
    const isMoved = handover === "moved";
    return (
      <div
        className={styles.card}
        data-node-state={handover}
        role="status"
        aria-label={t("node.status.label")}
      >
        <StatusIcon variant={isMoved ? "paused" : "connecting"} />
        <div className={styles.text}>
          <p>{t(isMoved ? "node.moved" : "node.taking", { brand: BRAND_NAME })}</p>
          {isMoved && (
            <button
              type="button"
              className={styles.reload}
              onClick={() => {
                takeNodeHere(PAGE_NODE_LOCK_NAME, () => pendingRedeemHref());
              }}
            >
              {t("node.useHere")}
            </button>
          )}
        </div>
      </div>
    );
  }

  if ("stopped" in status) {
    return (
      <div
        className={classNames(styles.card, styles.stopped)}
        data-node-state="stopped"
        role="status"
        aria-label={t("node.status.label")}
      >
        <StatusIcon variant="stopped" />
        <div className={styles.text}>
          <p>{t(STOPPED_KEYS[status.stopped], { brand: BRAND_NAME })}</p>
          {USE_HERE_HELPS.has(status.stopped) && (
            <button
              type="button"
              className={styles.reload}
              onClick={() => {
                takeNodeHere(PAGE_NODE_LOCK_NAME, () => pendingRedeemHref());
              }}
            >
              {t("node.useHere")}
            </button>
          )}
          {RELOAD_HELPS.has(status.stopped) && (
            <button
              type="button"
              className={styles.reload}
              onClick={() => {
                window.location.reload();
              }}
            >
              {t("node.reload")}
            </button>
          )}
        </div>
      </div>
    );
  }

  const { phase } = status;
  return (
    <div
      className={styles.pill}
      data-node-state={phase}
      role="status"
      aria-label={t("node.status.label")}
    >
      <StatusIcon variant={phase} />
      <span>{t(PHASE_KEYS[phase])}</span>
    </div>
  );
}

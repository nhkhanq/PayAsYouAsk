import type { JSX } from "react";
import type { NodePhase, NodeStoppedCode } from "@payasyouask/fiber";
import styles from "#src/components/node-status.module.css";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import type { NodeStatus as Status } from "#src/node/node-runtime.ts";
import { routeHref } from "#src/routes.ts";

type IconKind = NodePhase | "stopped" | "credit";

const NODE_ID_SHOWN_CHARS = 10;

// Each state has its own shape as well as its own colour.
const ICON_PATHS: Readonly<Record<IconKind, string>> = {
  starting: "M12 4a8 8 0 1 1-8 8",
  connecting: "M4 9h12l-3-3M20 15H8l3 3",
  ready: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z",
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
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICON_PATHS[variant]} />
    </svg>
  );
}

export function NodeStatus({ status }: { readonly status: Status }): JSX.Element {
  const { t } = useI18n();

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
          <p>{t("node.credit.howTo")}</p>
          <p>
            <a className={styles.link} href={routeHref("credit")}>
              {t("credit.learnMore")}
            </a>
          </p>
        </div>
      </div>
    );
  }

  if ("stopped" in status) {
    return (
      <div
        className={styles.card}
        data-node-state="stopped"
        role="status"
        aria-label={t("node.status.label")}
      >
        <StatusIcon variant="stopped" />
        <p className={styles.text}>{t(STOPPED_KEYS[status.stopped], { brand: BRAND_NAME })}</p>
      </div>
    );
  }

  const { phase, nodeId } = status;
  return (
    <div
      className={styles.line}
      data-node-state={phase}
      role="status"
      aria-label={t("node.status.label")}
    >
      <StatusIcon variant={phase} />
      <span>{t(PHASE_KEYS[phase])}</span>
      {nodeId !== undefined && (
        <span className={styles.muted} translate="no">
          {t("node.id", { id: nodeId.slice(0, NODE_ID_SHOWN_CHARS) })}
        </span>
      )}
    </div>
  );
}

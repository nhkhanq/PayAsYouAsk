import { Button, Switch } from "antd";
import { useSyncExternalStore } from "react";
import type { JSX } from "react";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/sync/ui/sync-section.module.css";
import type { SyncStatus } from "#src/features/sync/sync-engine.ts";

export type SyncControls = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getStatus: () => SyncStatus;
  readonly setOff: (isOff: boolean) => void;
  readonly syncNow: () => void;
};

export function useSyncControlsStatus(controls: SyncControls): SyncStatus {
  return useSyncExternalStore(controls.subscribe, controls.getStatus, controls.getStatus);
}

const ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  SYNC_UNREACHABLE: "sync.error.unreachable",
  SYNC_UNREADABLE: "sync.error.unreadable",
  SYNC_REFUSED: "sync.error.refused",
};

function useStatusText(status: SyncStatus): string {
  const { t, locale } = useI18n();
  switch (status.state) {
    case "off":
      return t("sync.status.off");
    case "unavailable":
      return t("sync.status.unavailable");
    case "syncing":
      return t("sync.status.syncing");
    case "synced": {
      const time = new Date(status.atMs).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
      });
      return status.isCut
        ? t("sync.status.syncedCut", { time })
        : t("sync.status.synced", { time });
    }
    case "error":
      return t(ERROR_KEYS[status.code] ?? "sync.error.refused");
  }
}

export function SyncSection({ controls }: { readonly controls: SyncControls }): JSX.Element {
  const { t } = useI18n();
  const status = useSyncControlsStatus(controls);
  const isOn = status.state !== "off";
  const text = useStatusText(status);
  return (
    <section className={styles.section} aria-labelledby="sync-title">
      <h2 className={styles.sectionTitle} id="sync-title">
        {t("sync.title")}
      </h2>
      <p className={styles.note}>{t("sync.lead")}</p>
      <p className={styles.note}>{t("sync.notSynced")}</p>
      <label className={styles.label}>
        <Switch
          checked={isOn}
          data-action="sync-toggle"
          onChange={(isChecked) => {
            controls.setOff(!isChecked);
          }}
        />{" "}
        {t("sync.toggle")}
      </label>
      <p
        className={styles.note}
        role={status.state === "error" ? "alert" : "status"}
        data-sync-state={status.state}
      >
        {text}
      </p>
      {isOn && (
        <Button
          shape="round"
          data-action="sync-now"
          disabled={status.state === "syncing" || status.state === "unavailable"}
          onClick={controls.syncNow}
        >
          {t("sync.now")}
        </Button>
      )}
    </section>
  );
}

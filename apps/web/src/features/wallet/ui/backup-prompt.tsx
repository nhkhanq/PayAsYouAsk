import { useEffect, useState } from "react";
import type { JSX } from "react";
import { Icon } from "#src/shared/ui/icon.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { PageNodeStore } from "#src/shared/node/indexed-db-node-store.ts";
import { routeHref } from "#src/shared/routing/routes.ts";
import styles from "#src/features/wallet/ui/backup-prompt.module.css";
import {
  shouldAskForBackup,
  type BackupMark,
  type NodeOnRecord,
} from "#src/shared/node/backup-mark.ts";

export type BackupState = {
  readonly node: NodeOnRecord | undefined;
  readonly mark: BackupMark | undefined;
};

export type BackupStateSource = Pick<
  PageNodeStore,
  "load" | "loadBackupMark" | "subscribeBackupMark"
>;

const NOTHING_READ: BackupState = { node: undefined, mark: undefined };

// The keys stay out of React state: only the prefix and the known channels are kept.
export function useBackupState(
  store: BackupStateSource,
  subscribeStatus: (listener: () => void) => () => void,
): BackupState {
  const [state, setState] = useState(NOTHING_READ);
  useEffect(() => {
    let isCurrent = true;
    const read = async (): Promise<void> => {
      try {
        const [stored, mark] = await Promise.all([store.load(), store.loadBackupMark()]);
        const node = stored && {
          databasePrefix: stored.databasePrefix,
          knownChannels: stored.knownChannels,
        };
        if (isCurrent) setState({ node, mark });
      } catch {
        // Kept as last read: the node status already reports a key store that cannot be read.
      }
    };
    void read();
    const stopStatus = subscribeStatus(() => void read());
    const stopMark = store.subscribeBackupMark(() => void read());
    return () => {
      isCurrent = false;
      stopStatus();
      stopMark();
    };
  }, [store, subscribeStatus]);
  return state;
}

export function BackupPrompt({ state }: { readonly state: BackupState }): JSX.Element | null {
  const { t } = useI18n();
  if (!shouldAskForBackup(state.node, state.mark)) return null;
  return (
    <p className={styles.prompt} data-backup-prompt>
      <a className={styles.promptLink} href={routeHref("wallet")}>
        <Icon name="shield" size={18} />
        <span className={styles.promptText}>{t("backup.prompt")}</span>
        <Icon name="chevron" size={16} className={styles.promptGo} />
      </a>
    </p>
  );
}

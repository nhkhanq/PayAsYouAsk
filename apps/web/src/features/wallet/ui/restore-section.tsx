import { Button } from "antd";
import { type JSX, type SubmitEvent, useState } from "react";
import { Icon } from "#src/shared/ui/icon.tsx";
import { PasswordInput } from "#src/shared/ui/password-input.tsx";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import { BACKUP_FILE_TYPE } from "#src/features/wallet/key-backup-file.ts";
import {
  restoreFromBackupFile,
  type RestoreFromFileResult,
} from "#src/features/wallet/restore-keys.ts";
import { formField, Result } from "#src/features/wallet/ui/result.tsx";
import type { WalletServices } from "#src/features/wallet/wallet-services.ts";

const BACKUP_FILE_ACCEPT = `.backup,${BACKUP_FILE_TYPE}`;

type RestoreState =
  | { readonly kind: "idle" | "restoring" | "error" }
  | { readonly kind: "result"; readonly result: RestoreFromFileResult };

function restoreMessage(result: RestoreFromFileResult): MessageKey {
  if ("ok" in result) return "restore.done";
  return result.refuse === "NODE_IN_OTHER_TAB" ? "node.otherTab" : `restore.${result.refuse}`;
}

export function RestoreSection({ services }: { readonly services: WalletServices }): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<RestoreState>({ kind: "idle" });
  const [fileName, setFileName] = useState<string | undefined>(undefined);

  async function restore(form: HTMLFormElement): Promise<void> {
    const file = new FormData(form).get("backupFile");
    const password = formField(form, "password");
    if (!(file instanceof File)) return;
    setState({ kind: "restoring" });
    try {
      const result = await restoreFromBackupFile({
        bytes: new Uint8Array(await file.arrayBuffer()),
        password,
        store: services.store,
        stopNode: () => services.runtime.stop(),
        lockStore: services.lockStore,
        newDatabasePrefix: services.newDatabasePrefix,
        readOnChainShannons: (keys) => services.sweepPort(keys.ckbKey).onChainShannons(),
      });
      form.reset();
      setFileName(undefined);
      setState({ kind: "result", result });
      if ("ok" in result) services.reload();
    } catch {
      // Converted to a message: nothing was replaced unless the one write committed.
      setState({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="restore-title">
      <h2 className={styles.sectionTitle} id="restore-title">
        {t("restore.title")}
      </h2>
      <p className={styles.note}>{t("restore.channelNote")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void restore(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="restore-file">
          {t("restore.file")}
        </label>
        <input
          className={styles.fileInput}
          id="restore-file"
          name="backupFile"
          type="file"
          accept={BACKUP_FILE_ACCEPT}
          required
          onChange={(event) => {
            setFileName(event.currentTarget.files?.[0]?.name);
          }}
        />
        <label className={styles.file} htmlFor="restore-file" aria-hidden="true">
          <Icon name="upload" size={20} />
          <span>{fileName ?? t("restore.chooseFile")}</span>
        </label>
        <label className={styles.label} htmlFor="restore-password">
          {t("backup.password")}
        </label>
        <PasswordInput id="restore-password" name="password" autoComplete="current-password" />
        <Button
          type="primary"
          htmlType="submit"
          disabled={state.kind === "restoring"}
          aria-busy={state.kind === "restoring"}
        >
          {t("restore.submit")}
        </Button>
      </form>
      {state.kind === "result" && (
        <Result
          tone={"ok" in state.result ? "paid" : "refused"}
          data-state="restore"
          data-code={"ok" in state.result ? state.result.ok : state.result.refuse}
        >
          {t(restoreMessage(state.result), { brand: BRAND_NAME })}
        </Result>
      )}
      {state.kind === "error" && (
        <Result tone="unknown" data-state="error">
          {t("wallet.error")}
        </Result>
      )}
    </section>
  );
}

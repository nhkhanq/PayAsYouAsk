import { Button } from "antd";
import { type JSX, type SubmitEvent, useState } from "react";
import { PasswordInput } from "#src/shared/ui/password-input.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import styles from "#src/features/wallet/ui/wallet-screen.module.css";
import {
  BACKUP_PASSWORD_MIN_LENGTH,
  backupFileName,
  type BackupPasswordRefusalCode,
  createBackupFile,
} from "#src/features/wallet/key-backup-file.ts";
import { formField, Result } from "#src/features/wallet/ui/result.tsx";
import type { WalletServices } from "#src/features/wallet/wallet-services.ts";

type BackupFormState =
  | { readonly kind: "idle" | "saving" | "saved" | "error" }
  | { readonly kind: "refused"; readonly code: BackupPasswordRefusalCode };

export function BackupSection({ services }: { readonly services: WalletServices }): JSX.Element {
  const { t } = useI18n();
  const [state, setState] = useState<BackupFormState>({ kind: "idle" });

  async function save(form: HTMLFormElement): Promise<void> {
    const password = formField(form, "password");
    const passwordAgain = formField(form, "passwordAgain");
    setState({ kind: "saving" });
    try {
      const stored = await services.store.load();
      if (stored === undefined) {
        setState({ kind: "error" });
        return;
      }
      const made = await createBackupFile({ keys: stored.keys, password, passwordAgain });
      if ("refuse" in made) {
        setState({ kind: "refused", code: made.refuse });
        return;
      }
      services.saveFile(made.ok, backupFileName(services.nowMs()));
      await services.store.saveBackupMark({ databasePrefix: stored.databasePrefix });
      form.reset();
      setState({ kind: "saved" });
    } catch {
      // Converted to a message: nothing was sent, and the backup can be made again.
      setState({ kind: "error" });
    }
  }

  return (
    <section className={styles.section} aria-labelledby="backup-title">
      <h2 className={styles.sectionTitle} id="backup-title">
        {t("backup.title")}
      </h2>
      <p className={styles.note}>{t("backup.lead")}</p>
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          void save(event.currentTarget);
        }}
      >
        <label className={styles.label} htmlFor="backup-password">
          {t("backup.password")}
        </label>
        <PasswordInput
          id="backup-password"
          name="password"
          autoComplete="new-password"
          aria-describedby="backup-password-note"
        />
        <label className={styles.label} htmlFor="backup-password-again">
          {t("backup.passwordAgain")}
        </label>
        <PasswordInput
          id="backup-password-again"
          name="passwordAgain"
          autoComplete="new-password"
        />
        <p className={styles.note} id="backup-password-note">
          {t("backup.passwordNote")}
        </p>
        <Button
          type="primary"
          htmlType="submit"
          disabled={state.kind === "saving"}
          aria-busy={state.kind === "saving"}
        >
          {t("backup.save")}
        </Button>
      </form>
      {state.kind === "saving" && (
        <Result tone="pending" data-state="saving">
          {t("backup.saving")}
        </Result>
      )}
      {state.kind === "saved" && (
        <Result tone="paid" data-state="saved">
          {t("backup.saved")}
        </Result>
      )}
      {state.kind === "refused" && (
        <Result tone="refused" data-state="refused" data-code={state.code}>
          {t(`backup.${state.code}`, { min: String(BACKUP_PASSWORD_MIN_LENGTH) })}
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

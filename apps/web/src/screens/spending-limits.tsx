import {
  formatCkb,
  NO_SPENDING_LIMITS,
  parseCkb,
  spentTodayShannons,
  type SpendingLimits,
} from "@payasyouask/core";
import { useState } from "react";
import type { JSX, SubmitEvent } from "react";
import type { SpendingStore } from "#src/chat/spending-store.ts";
import { classNames } from "#src/class-names.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/chat-screen.module.css";

type SaveState = "idle" | "saved" | "invalid" | "not-saved";

const SAVE_VIEW: Readonly<Record<Exclude<SaveState, "idle">, { key: MessageKey; ok: boolean }>> = {
  saved: { key: "limits.saved", ok: true },
  invalid: { key: "limits.invalid", ok: false },
  "not-saved": { key: "limits.notSaved", ok: false },
};

const DAILY_FIELD = "daily";
const modelField = (model: string): string => `model:${model}`;

const toInput = (shannons: bigint | undefined): string =>
  shannons === undefined ? "" : formatCkb(shannons).replace(/ CKB$|,/g, "");

// Blank means no limit; undefined means the text is not an amount.
function readField(form: FormData, name: string): bigint | null | undefined {
  const value = form.get(name);
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? null : parseCkb(text);
}

function limitsFrom(
  form: FormData,
  models: readonly string[],
  current: SpendingLimits,
): SpendingLimits | undefined {
  const daily = readField(form, DAILY_FIELD);
  if (daily === undefined) return undefined;
  const perModelShannons = new Map(current.perModelShannons);
  for (const model of models) {
    const amount = readField(form, modelField(model));
    if (amount === undefined) return undefined;
    if (amount === null) perModelShannons.delete(model);
    else perModelShannons.set(model, amount);
  }
  return { ...(daily === null ? {} : { dailyShannons: daily }), perModelShannons };
}

// Read again whenever `spendsKey` changes (a spend may have been recorded) and after a save.
export function SpendingLimitsSection(props: {
  readonly store: SpendingStore;
  readonly models: readonly string[];
  readonly nowMs: () => number;
  readonly spendsKey: string;
}): JSX.Element {
  const { t } = useI18n();
  const { store, spendsKey } = props;
  const [save, setSave] = useState<SaveState>("idle");
  const [saves, setSaves] = useState(0);
  const loadKey = `${spendsKey}/${saves.toString()}`;
  const [loaded, setLoaded] = useState(() => ({ key: loadKey, value: store.load() }));
  if (loaded.key !== loadKey) setLoaded({ key: loadKey, value: store.load() });
  const current = loaded.value;
  const limits = current?.limits ?? NO_SPENDING_LIMITS;
  const models = [...new Set([...props.models, ...limits.perModelShannons.keys()])];

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const next = limitsFrom(new FormData(event.currentTarget), models, limits);
    if (next === undefined) {
      setSave("invalid");
      return;
    }
    const isSaved = store.saveLimits(next);
    setSave(isSaved ? "saved" : "not-saved");
    if (isSaved) setSaves((count) => count + 1);
  };

  const view = save === "idle" ? undefined : SAVE_VIEW[save];
  return (
    <section className={styles.limits} aria-labelledby="limits-title">
      <h2 className={styles.sectionTitle} id="limits-title">
        {t("limits.title")}
      </h2>
      <p>{t("limits.lead")}</p>
      <p data-spent-today="">
        {current === undefined
          ? t("limits.unreadable")
          : t("limits.spentToday", {
              amount: formatCkb(spentTodayShannons(current.spends, props.nowMs())),
            })}
      </p>
      <form className={styles.form} onSubmit={onSubmit} key={saves}>
        <label className={styles.field}>
          <span className={styles.label}>{t("limits.daily")}</span>
          <input
            className={styles.input}
            name={DAILY_FIELD}
            inputMode="decimal"
            defaultValue={toInput(limits.dailyShannons)}
          />
        </label>
        {models.map((model) => (
          <label className={styles.field} key={model}>
            <span className={styles.label}>{t("limits.model", { model })}</span>
            <input
              className={styles.input}
              name={modelField(model)}
              inputMode="decimal"
              defaultValue={toInput(limits.perModelShannons.get(model))}
            />
          </label>
        ))}
        <p className={styles.hint}>{t("limits.hint")}</p>
        <button type="submit" className={styles.secondary}>
          {t("limits.save")}
        </button>
      </form>
      {view === undefined ? null : (
        <p
          className={classNames(styles.status, view.ok ? undefined : styles.refused)}
          data-state={`limits-${save}`}
          role={view.ok ? "status" : "alert"}
        >
          {t(view.key)}
        </p>
      )}
    </section>
  );
}

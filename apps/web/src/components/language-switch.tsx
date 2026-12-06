import type { ChangeEvent, JSX } from "react";
import styles from "#src/components/language-switch.module.css";
import { useI18n } from "#src/i18n/i18n-context.tsx";

type LanguageSwitchProps = {
  readonly locales: readonly string[];
  readonly names: Readonly<Record<string, string>>;
};

export function LanguageSwitch({ locales, names }: LanguageSwitchProps): JSX.Element | null {
  const { t, locale, setLocale } = useI18n();
  if (locales.length < 2) {
    return null;
  }

  function onChange(event: ChangeEvent<HTMLSelectElement>): void {
    setLocale(event.target.value);
  }

  return (
    <label className={styles.field}>
      <span className={styles.label}>{t("language.label")}</span>
      <select className={styles.select} value={locale} onChange={onChange}>
        {locales.map((code) => (
          <option key={code} value={code} lang={code}>
            {names[code] ?? code}
          </option>
        ))}
      </select>
    </label>
  );
}

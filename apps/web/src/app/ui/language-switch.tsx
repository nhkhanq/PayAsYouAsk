import type { JSX } from "react";
import { Select } from "#src/shared/ui/select.tsx";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";

type LanguageSwitchProps = {
  readonly locales: readonly string[];
  readonly names: Readonly<Record<string, string>>;
};

export function LanguageSwitch({ locales, names }: LanguageSwitchProps): JSX.Element | null {
  const { t, locale, setLocale } = useI18n();
  if (locales.length < 2) {
    return null;
  }
  return (
    <Select
      label={t("language.label")}
      value={locale}
      options={locales.map((code) => ({ value: code, label: names[code] ?? code }))}
      onChange={setLocale}
      placement="up"
    />
  );
}

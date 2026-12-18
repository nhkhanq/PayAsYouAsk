import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { JSX, ReactNode } from "react";
import { CATALOGUES, DEFAULT_LOCALE } from "#src/shared/i18n/messages.ts";
import type { Catalogues, MessageKey } from "#src/shared/i18n/messages.ts";
import { translate } from "#src/shared/i18n/translate.ts";
import type { TranslateParams } from "#src/shared/i18n/translate.ts";

export type I18n = {
  readonly t: (key: MessageKey, params?: TranslateParams) => string;
  readonly locale: string;
  readonly locales: readonly string[];
  readonly names: Readonly<Record<string, string>>;
  readonly setLocale: (locale: string) => void;
};

const I18nContext = createContext<I18n | null>(null);

type I18nProviderProps = {
  readonly catalogues?: Catalogues;
  readonly initialLocale?: string;
  readonly children: ReactNode;
};

export function I18nProvider({
  catalogues = CATALOGUES,
  initialLocale = DEFAULT_LOCALE,
  children,
}: I18nProviderProps): JSX.Element {
  const [locale, setLocale] = useState(initialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<I18n>(() => {
    const messages = catalogues[locale] ?? catalogues[DEFAULT_LOCALE];
    if (!messages) {
      throw new Error(`No catalogue for locale "${locale}" and none for "${DEFAULT_LOCALE}".`);
    }
    return {
      t: (key, params) => translate(messages, key, params),
      locale,
      locales: Object.keys(catalogues),
      names: Object.fromEntries(
        Object.entries(catalogues).map(([code, entry]) => [code, entry["language.name"]]),
      ),
      setLocale,
    };
  }, [catalogues, locale]);

  return <I18nContext value={value}>{children}</I18nContext>;
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) {
    throw new Error("useI18n must be used inside an I18nProvider.");
  }
  return value;
}

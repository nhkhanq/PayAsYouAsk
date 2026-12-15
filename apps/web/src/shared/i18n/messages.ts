import { en } from "#src/shared/i18n/messages/en.ts";

export type MessageKey = keyof typeof en;
export type Messages = Readonly<Record<MessageKey, string>>;
export type LocaleCode = "en";
export type Catalogues = Readonly<Record<string, Messages>>;

export const DEFAULT_LOCALE: LocaleCode = "en";

export const CATALOGUES: Readonly<Record<LocaleCode, Messages>> = { en };

const PARAM_PATTERN = /\{(\w+)\}/g;

export function paramNames(message: string): readonly string[] {
  return [...message.matchAll(PARAM_PATTERN)].map((match) => match[1] ?? "").sort();
}

/** Returns one line per problem; an empty list means the catalogue matches the reference. */
export function assertCataloguesComplete(
  reference: Messages,
  catalogues: Catalogues,
): readonly string[] {
  const problems: string[] = [];
  const referenceKeys = Object.keys(reference);
  for (const [code, messages] of Object.entries(catalogues)) {
    const record: Readonly<Record<string, string | undefined>> = messages;
    for (const key of referenceKeys) {
      const value = record[key];
      if (value === undefined) {
        problems.push(`${code}: missing key ${key}`);
        continue;
      }
      if (value.trim() === "") {
        problems.push(`${code}: empty value for ${key}`);
      }
      const expected = paramNames(reference[key as MessageKey]).join(",");
      if (paramNames(value).join(",") !== expected) {
        problems.push(`${code}: parameters of ${key} differ from the reference`);
      }
    }
    for (const key of Object.keys(record)) {
      if (!referenceKeys.includes(key)) {
        problems.push(`${code}: unknown key ${key}`);
      }
    }
  }
  return problems;
}

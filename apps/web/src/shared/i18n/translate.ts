import type { MessageKey, Messages } from "#src/shared/i18n/messages.ts";

export type TranslateParams = Readonly<Record<string, string | number>>;

export class MissingMessageError extends Error {
  readonly code = "MESSAGE_MISSING";

  constructor(key: string) {
    super(`MESSAGE_MISSING: no message for key "${key}".`);
  }
}

export function translate(messages: Messages, key: MessageKey, params?: TranslateParams): string {
  const template = (messages as Readonly<Record<string, string | undefined>>)[key];
  if (template === undefined) {
    throw new MissingMessageError(key);
  }
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => {
    const value = params?.[name];
    return value === undefined ? placeholder : String(value);
  });
}

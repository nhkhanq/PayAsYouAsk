import { describe, expect, it } from "vitest";
import { en } from "#src/shared/i18n/messages/en.ts";
import { MissingMessageError, translate } from "#src/shared/i18n/translate.ts";
import type { MessageKey } from "#src/shared/i18n/messages.ts";

describe("translate", () => {
  it("returns the English label for a key", () => {
    expect(translate(en, "nav.chat")).toBe("Chat");
  });

  it("substitutes named parameters", () => {
    expect(translate(en, "chat.balance", { amount: "12 CKB" })).toBe("12 CKB in your channel");
  });

  it("leaves a placeholder in place when its parameter is not given", () => {
    expect(translate(en, "chat.balance")).toContain("{amount}");
  });

  it("throws a coded error for a key that is not in the catalogue", () => {
    const unknown = "nav.nope" as MessageKey;
    expect(() => translate(en, unknown)).toThrow(MissingMessageError);
    expect(() => translate(en, unknown)).toThrow(/MESSAGE_MISSING/);
  });
});

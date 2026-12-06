import { describe, expect, it } from "vitest";
import { en } from "#src/i18n/messages/en.ts";
import { MissingMessageError, translate } from "#src/i18n/translate.ts";
import type { MessageKey } from "#src/i18n/messages.ts";

describe("translate", () => {
  it("returns the English label for a key", () => {
    expect(translate(en, "nav.chat")).toBe("Chat");
  });

  it("substitutes named parameters", () => {
    expect(translate(en, "screen.comingSoon", { screen: "Wallet" })).toBe(
      "Wallet is coming. Nothing on this screen is real yet.",
    );
  });

  it("leaves a placeholder in place when its parameter is not given", () => {
    expect(translate(en, "screen.comingSoon")).toContain("{screen}");
  });

  it("throws a coded error for a key that is not in the catalogue", () => {
    const unknown = "nav.nope" as MessageKey;
    expect(() => translate(en, unknown)).toThrow(MissingMessageError);
    expect(() => translate(en, unknown)).toThrow(/MESSAGE_MISSING/);
  });
});

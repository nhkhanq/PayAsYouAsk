import { describe, expect, it } from "vitest";
import { en } from "#src/shared/i18n/messages/en.ts";
import { assertCataloguesComplete, CATALOGUES } from "#src/shared/i18n/messages.ts";
import type { Messages } from "#src/shared/i18n/messages.ts";

describe("catalogues", () => {
  it("ships every locale with exactly the keys, values and parameters of English", () => {
    expect(assertCataloguesComplete(en, CATALOGUES)).toEqual([]);
  });

  it("reports a key a locale is missing", () => {
    const broken = Object.fromEntries(
      Object.entries(en).filter(([key]) => key !== "nav.help"),
    ) as unknown as Messages;
    expect(assertCataloguesComplete(en, { xx: broken })).toEqual(["xx: missing key nav.help"]);
  });

  it("reports an empty value and a changed parameter set", () => {
    const broken: Messages = { ...en, "nav.chat": " ", "chat.balance": "Soon" };
    expect(assertCataloguesComplete(en, { xx: broken })).toEqual([
      "xx: empty value for nav.chat",
      "xx: parameters of chat.balance differ from the reference",
    ]);
  });

  it("reports a key English does not have", () => {
    const broken = { ...en, "extra.key": "x" } as unknown as Messages;
    expect(assertCataloguesComplete(en, { xx: broken })).toEqual(["xx: unknown key extra.key"]);
  });
});

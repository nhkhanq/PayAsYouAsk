import { describe, expect, it } from "vitest";
import { readListedPrices } from "#src/features/developers/listed-prices.ts";

const quote = (model: string, kind: string, price: string, extra: object = {}): object => ({
  model,
  kind,
  priceUsdMicros: price,
  totalShannons: `${price}00`,
  ...extra,
});
const priced = (usd: bigint): object => ({ usdMicros: usd, totalShannons: usd * 100n });

describe("readListedPrices", () => {
  it("puts a chat model's variants in one row, in the order the service lists them", () => {
    const { chat } = readListedPrices({
      quotes: [
        quote("auto:doc", "chat", "30"),
        quote("auto", "chat", "10"),
        quote("m-1", "chat", "5"),
        quote("m-1:app", "chat", "90"),
      ],
    });
    expect(chat).toEqual([
      { model: "auto", message: priced(10n), document: priced(30n) },
      { model: "m-1", message: priced(5n), app: priced(90n) },
    ]);
  });

  it("keeps images and videos apart from chat", () => {
    const { chat, media } = readListedPrices({
      quotes: [
        quote("draw", "image", "8"),
        quote("film", "image", "96", { media: "video", videoSeconds: 4 }),
      ],
    });
    expect(chat).toEqual([]);
    expect(media).toEqual([
      { model: "draw", price: priced(8n) },
      { model: "film", price: priced(96n), videoSeconds: 4 },
    ]);
  });

  it("skips what it cannot read instead of showing a wrong price", () => {
    const broken = [
      null,
      "x",
      { model: "no-price", kind: "chat" },
      quote("float", "chat", "1.5"),
      quote("minus", "chat", "-1"),
      quote("other", "audio", "1"),
    ];
    expect(readListedPrices({ quotes: broken })).toEqual({ chat: [], media: [] });
    expect(readListedPrices(undefined)).toEqual({ chat: [], media: [] });
    expect(readListedPrices({ quotes: "none" })).toEqual({ chat: [], media: [] });
  });
});

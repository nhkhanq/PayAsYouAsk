// @vitest-environment jsdom
import { formatCkb } from "@payasyouask/core";
import axe from "axe-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatQuote } from "#src/shared/api/service-client.ts";
import type { ImageItem, ImageSession, ImageState } from "#src/features/images/image-session.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { ImagesScreen } from "#src/features/images/ui/images-screen.tsx";
import "#test/support/ant-dom.ts";

const HASH = `0x${"12".repeat(32)}`;
const QUOTE: ChatQuote = {
  model: "test-image-model",
  kind: "image",
  priceUsdMicros: 40_000n,
  priceShannons: 6_000_000_000n,
  feeShannons: 120_000_000n,
  validUntilMs: 1_800_000_060_000,
};
const HELD_SHANNONS = 6_120_000_000n;
const BALANCE_SHANNONS = 100_000_000_000n;
const base = { model: "test-image-model", holdShannons: HELD_SHANNONS, isSimulated: false };
const HELD: ImageItem = { ...base, id: "image-1", prompt: "A kite", status: "generating" };
const DELIVERED: ImageItem = {
  ...base,
  id: "image-2",
  prompt: "A boat",
  status: "delivered",
  imageUrl: "data:image/png;base64,iVBORw0KGgo=",
  isSimulated: true,
  receipt: {
    priceUsdMicros: 40_000n,
    priceShannons: QUOTE.priceShannons,
    feeShannons: 6_000_000n,
    paymentHash: HASH,
    paidAtMs: 1_800_000_000_000,
  },
};
const REFUSED: ImageItem = {
  ...base,
  id: "image-3",
  prompt: "A cat",
  status: "not-charged",
  notCharged: "CONTENT_REFUSED",
};
const STATE: ImageState = {
  quote: { kind: "ready", isSimulated: true, quotes: [QUOTE], model: QUOTE.model, quote: QUOTE },
  items: [DELIVERED, REFUSED, HELD],
  funds: { inChannelShannons: BALANCE_SHANNONS, heldShannons: HELD_SHANNONS },
  hasPending: true,
};
const SERIOUS = new Set(["serious", "critical"]);

let container: HTMLDivElement;
let root: Root;

function fixedSession(state: ImageState): ImageSession {
  return {
    getState: () => state,
    subscribe: () => () => undefined,
    start: () => Promise.resolve(),
    selectModel: () => undefined,
    send: () => Promise.resolve(),
    checkAgain: () => Promise.resolve(),
    stop: () => undefined,
  };
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

describe("ImagesScreen", () => {
  it("shows the price, held money as held, each outcome, and receipts in the gallery", async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <ImagesScreen services={{ session: fixedSession(STATE) }} />
        </I18nProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const text = (selector: string): string => container.querySelector(selector)?.textContent ?? "";
    expect(text('[data-state="ready"]')).toContain(formatCkb(QUOTE.priceShannons));
    expect(text("[data-balance]")).toContain(formatCkb(BALANCE_SHANNONS));
    expect(text("[data-held]")).toContain("held for an image, not spent");
    const held = text('li[data-state="generating"]');
    expect(held).toContain(`${formatCkb(HELD_SHANNONS)} held in your channel, not spent`);
    expect(held.toLowerCase()).not.toContain("charged");
    expect(text('li[data-state="delivered"] [data-receipt]')).toContain(HASH);
    expect(container.querySelector('li[data-state="delivered"] img')).not.toBeNull();
    const refused = text('li[data-state="not-charged"]');
    expect(refused).toContain("Not charged: the provider refused this prompt");
    expect(refused).toContain("balance is unchanged");
    expect(container.querySelector('li[data-state="not-charged"] [data-receipt]')).toBeNull();
    const results = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    const serious = results.violations.filter((found) => SERIOUS.has(found.impact ?? ""));
    expect(serious.map((found) => found.id)).toEqual([]);
  });

  it("plays a delivered video with controls and offers it as an MP4", async () => {
    const video: ImageItem = {
      ...DELIVERED,
      id: "video-1",
      model: "veo-3.1-lite",
      prompt: "Waves at dusk",
      imageUrl: "blob:video",
      imageType: "video/mp4",
      isSimulated: false,
    };
    const videoQuote = { ...QUOTE, model: "veo-3.1-lite", videoSeconds: 4 };
    const state: ImageState = {
      ...STATE,
      quote: { ...STATE.quote, quotes: [QUOTE, videoQuote] } as ImageState["quote"],
      items: [video],
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <ImagesScreen services={{ session: fixedSession(state) }} />
        </I18nProvider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const entry = container.querySelector('li[data-state="delivered"]');
    const player = entry?.querySelector("video");
    expect(player?.getAttribute("src")).toBe("blob:video");
    expect(player?.hasAttribute("controls")).toBe(true);
    expect(player?.getAttribute("aria-label")).toBe("Video for: Waves at dusk");
    expect(entry?.querySelector("img")).toBeNull();
    expect(entry?.querySelector("a[download]")?.getAttribute("download")).toMatch(/\.mp4$/);
  });
});

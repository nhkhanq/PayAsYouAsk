// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BackupPrompt, type BackupState } from "#src/features/wallet/ui/backup-prompt.tsx";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";

const PREFIX = "payasyouask:testnet:one";
const CHANNEL = { channelId: `0x${"22".repeat(32)}`, peerPubkey: `02${"aa".repeat(32)}` };

let container: HTMLDivElement;
let root: Root;

async function show(state: BackupState): Promise<void> {
  await act(() => {
    root.render(
      <I18nProvider>
        <BackupPrompt state={state} />
      </I18nProvider>,
    );
    return Promise.resolve();
  });
}

const prompt = (): Element | null => container.querySelector("[data-backup-prompt]");

beforeEach(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => {
    root.unmount();
    return Promise.resolve();
  });
  container.remove();
});

describe("backup prompt", () => {
  it("links to the wallet once a channel exists and no backup was saved", async () => {
    await show({ node: { databasePrefix: PREFIX, knownChannels: [CHANNEL] }, mark: undefined });
    expect(prompt()?.querySelector("a")?.getAttribute("href")).toBe("#/wallet");
  });

  it("hides once the backup mark is saved, and before any channel exists", async () => {
    const node = { databasePrefix: PREFIX, knownChannels: [CHANNEL] };
    await show({ node, mark: { databasePrefix: PREFIX } });
    expect(prompt()).toBeNull();
    await show({ node: { databasePrefix: PREFIX, knownChannels: [] }, mark: undefined });
    expect(prompt()).toBeNull();
  });
});

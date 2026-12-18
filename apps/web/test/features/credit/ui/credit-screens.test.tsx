// @vitest-environment jsdom
import { act } from "react";
import type { JSX } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCreditKeyStore } from "#src/features/credit/credit-key-store.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { en } from "#src/shared/i18n/messages/en.ts";
import { createPendingVoucher } from "#src/features/redeem/pending-voucher.ts";
import type { FetchFn } from "#src/shared/api/reseller-client.ts";
import { CreditChatScreen } from "#src/features/credit/ui/credit-chat-screen.tsx";
import { CreditScreen, type CreditServices } from "#src/features/credit/ui/credit-screen.tsx";
import { CreditWalletScreen } from "#src/features/credit/ui/credit-wallet-screen.tsx";
import "#test/support/ant-dom.ts";

let container: HTMLDivElement;
let root: Root;

async function show(screen: JSX.Element): Promise<void> {
  await act(() => {
    root.render(<I18nProvider>{screen}</I18nProvider>);
    return Promise.resolve();
  });
}

async function settle(): Promise<void> {
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    length: 0,
    clear: () => undefined,
    key: () => null,
    getItem: (name) => items.get(name) ?? null,
    removeItem: () => undefined,
    setItem: (name, value) => {
      items.set(name, value);
    },
  };
}

function servicesWith(fetchFn: FetchFn, hasKey: boolean): CreditServices {
  const storage = memoryStorage();
  const keyStore = createCreditKeyStore(
    () => storage,
    (length) => new Uint8Array(length).fill(3),
  );
  if (hasKey) keyStore.readOrCreate();
  return { fetchFn, keyStore, resellerUrl: undefined, pending: createPendingVoucher() };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status });

const QUOTES = { simulated: true, quotes: [{ model: "test-model", priceUsdMicros: "10000" }] };

function chatServices(lines: () => ReadableStream<Uint8Array>): CreditServices {
  return servicesWith(
    (url) =>
      Promise.resolve(
        url.endsWith("/v1/quotes") ? json(200, QUOTES) : new Response(lines(), { status: 200 }),
      ),
    true,
  );
}

async function sendPrompt(): Promise<void> {
  const prompt = container.querySelector("textarea");
  if (prompt === null) throw new Error("no prompt field");
  prompt.value = "hello";
  await act(() => {
    container.querySelector("form")?.requestSubmit();
    return Promise.resolve();
  });
}

const encode = (line: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(line)}\n`);
const text = (): string => container.textContent;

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

describe("credit screens", () => {
  it("say on the explainer and the credit wallet that PayAsYouAsk holds the credit", async () => {
    await show(<CreditScreen />);
    expect(text()).toContain("Credit held by PayAsYouAsk");
    expect(text()).toContain(en["node.credit.howTo"]);
    const fetchFn: FetchFn = () => Promise.resolve(json(401, { error: "CREDIT_ACCOUNT_UNKNOWN" }));
    await show(<CreditWalletScreen services={servicesWith(fetchFn, true)} />);
    await settle();
    expect(text()).toContain("Credit held by PayAsYouAsk");
    expect(text()).toContain(en["node.credit.howTo"]);
    expect(text()).toContain(en["credit.noCredit"]);
  });

  it("shows paid from credit only after the last line of the answer", async () => {
    let push: (line: unknown) => void = () => undefined;
    let end: () => void = () => undefined;
    const services = chatServices(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            push = (line) => {
              controller.enqueue(encode(line));
            };
            end = () => {
              controller.close();
            };
          },
        }),
    );
    await show(<CreditChatScreen services={services} />);
    await settle();
    expect(text()).toContain("test-model · 1¢ from credit");
    await sendPrompt();
    push({ delta: "Hi there" });
    await settle();
    expect(text()).toContain("Hi there");
    expect(text()).not.toContain("Paid from credit");
    push({ done: true, model: "test-model", chargedUsdMicros: "10000", heldBy: "PayAsYouAsk" });
    end();
    await settle();
    expect(text()).toContain("Paid from credit: 1¢");
  });

  it("shows not charged for an interrupted answer", async () => {
    const services = chatServices(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encode({ delta: "Hi" }));
            controller.enqueue(encode({ error: "ANSWER_INTERRUPTED", notCharged: true }));
            controller.close();
          },
        }),
    );
    await show(<CreditChatScreen services={services} />);
    await settle();
    await sendPrompt();
    await settle();
    expect(text()).toContain("Not charged.");
    expect(text()).not.toContain("Paid from credit");
  });
});

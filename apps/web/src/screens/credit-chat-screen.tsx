import { useState } from "react";
import type { JSX, SubmitEvent } from "react";
import {
  CREDIT_IMAGE_MODEL,
  sendCreditChat,
  type CreditChatPaid,
  type CreditUseOutcome,
} from "#src/credit/credit-client.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import {
  HeldBy,
  NeedCredit,
  NotCharged,
  pageServices,
  Result,
  Unconfirmed,
  useCreditQuotes,
  useDocumentTitle,
  type CreditServices,
} from "#src/screens/credit-screen.tsx";
import styles from "#src/screens/credit-screen.module.css";

type ChatState =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "done"; readonly outcome: CreditUseOutcome<CreditChatPaid> };

export function CreditChatScreen({
  services = pageServices(),
}: { readonly services?: CreditServices } = {}): JSX.Element {
  const { t } = useI18n();
  useDocumentTitle("chat.title");
  const { fetchFn, keyStore } = services;
  const quotes = useCreditQuotes(fetchFn);
  const [model, setModel] = useState<string | undefined>(undefined);
  const [answer, setAnswer] = useState("");
  const [state, setState] = useState<ChatState>({ kind: "idle" });
  const stored = keyStore.read();
  const creditKey = "ok" in stored ? stored.ok?.creditKey : undefined;
  const chatQuotes =
    quotes !== undefined && "ok" in quotes
      ? quotes.ok.filter((quote) => quote.model !== CREDIT_IMAGE_MODEL)
      : [];
  const quote = chatQuotes.find((each) => each.model === model) ?? chatQuotes[0];

  async function send(prompt: string): Promise<void> {
    if (creditKey === undefined || quote === undefined) return;
    setAnswer("");
    setState({ kind: "sending" });
    const outcome = await sendCreditChat(
      fetchFn,
      creditKey,
      { model: quote.model, prompt },
      (delta) => {
        setAnswer((text) => text + delta);
      },
    );
    setState({ kind: "done", outcome });
  }

  return (
    <section className={styles.screen}>
      <h1 className={styles.title} tabIndex={-1}>
        {t("chat.title")}
      </h1>
      <HeldBy />
      {creditKey === undefined && <NeedCredit />}
      {quotes !== undefined && "unavailable" in quotes && (
        <p className={styles.note}>{t("credit.pricesUnavailable")}</p>
      )}
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          const prompt = new FormData(event.currentTarget).get("prompt");
          if (typeof prompt === "string" && prompt.trim() !== "") void send(prompt);
        }}
      >
        {chatQuotes.length > 1 && (
          <>
            <label className={styles.label} htmlFor="credit-chat-model">
              {t("credit.modelLabel")}
            </label>
            <select
              className={styles.input}
              id="credit-chat-model"
              value={quote?.model}
              onChange={(event) => {
                setModel(event.currentTarget.value);
              }}
            >
              {chatQuotes.map((each) => (
                <option key={each.model} value={each.model}>
                  {each.model}
                </option>
              ))}
            </select>
          </>
        )}
        <label className={styles.label} htmlFor="credit-chat-prompt">
          {t("credit.chat.promptLabel")}
        </label>
        <textarea className={styles.textarea} id="credit-chat-prompt" name="prompt" required />
        {quote !== undefined && (
          <p className={styles.note} data-price={quote.priceUsdCents.toString()}>
            {t("credit.price", { model: quote.model, cents: quote.priceUsdCents.toString() })}
          </p>
        )}
        <button
          className={styles.button}
          type="submit"
          disabled={creditKey === undefined || quote === undefined || state.kind === "sending"}
        >
          {t("credit.chat.send")}
        </button>
      </form>
      {answer !== "" && (
        <p className={styles.answer} data-answer="">
          {answer}
        </p>
      )}
      {state.kind === "sending" && (
        <Result tone="pending" data-state="sending">
          <p className={styles.resultText}>{t("credit.chat.sending")}</p>
        </Result>
      )}
      {state.kind === "done" && <ChatOutcome outcome={state.outcome} />}
    </section>
  );
}

function ChatOutcome(props: { readonly outcome: CreditUseOutcome<CreditChatPaid> }): JSX.Element {
  const { t } = useI18n();
  const { outcome } = props;
  if ("notCharged" in outcome) return <NotCharged code={outcome.notCharged} />;
  if ("unconfirmed" in outcome) return <Unconfirmed />;
  return (
    <Result tone="paid" data-state="paid">
      <p className={styles.resultText}>
        {t("credit.chat.paid", { cents: outcome.paid.chargedUsdCents.toString() })}
      </p>
      {outcome.paid.isSimulated && <p className={styles.note}>{t("credit.chat.simulated")}</p>}
    </Result>
  );
}

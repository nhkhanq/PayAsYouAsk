import { formatCkb } from "@payasyouask/core";
import { useEffect, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import type { QuoteView } from "#src/chat/chat-session.ts";
import type { ImageItem, ImageSession, ImageStatus } from "#src/images/image-session.ts";
import { getPageImageSession, useImageSessionState } from "#src/images/use-image-session.ts";
import { classNames } from "#src/class-names.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/chat-screen.module.css";
import own from "#src/screens/images-screen.module.css";

export type ImageServices = { readonly session: ImageSession };

type Tone = "paid" | "pending" | "unknown" | "refused";

const STATUS_VIEW: Readonly<Record<ImageStatus, { key: MessageKey; tone: Tone }>> = {
  paying: { key: "images.state.paying", tone: "pending" },
  "not-yet": { key: "images.state.notYet", tone: "unknown" },
  held: { key: "images.state.held", tone: "pending" },
  generating: { key: "images.state.generating", tone: "pending" },
  unknown: { key: "images.state.unknown", tone: "unknown" },
  delivered: { key: "images.state.delivered", tone: "paid" },
  "fetch-again": { key: "images.state.fetchAgain", tone: "unknown" },
  "not-downloaded": { key: "images.state.notDownloaded", tone: "refused" },
  "not-charged": { key: "images.state.notChargedFailed", tone: "refused" },
  refused: { key: "images.state.refused", tone: "refused" },
  "price-changed": { key: "images.state.priceChanged", tone: "refused" },
};

const CAN_CHECK_AGAIN: ReadonlySet<ImageStatus> = new Set<ImageStatus>([
  "not-yet",
  "unknown",
  "fetch-again",
]);

const TONE_CLASSES: Readonly<Record<Tone, string | undefined>> = {
  paid: styles.paid,
  pending: styles.pending,
  unknown: styles.unknown,
  refused: styles.refused,
};

const QUOTE_KEYS: Readonly<Record<Exclude<QuoteView["kind"], "ready">, MessageKey>> = {
  loading: "images.priceLoading",
  unavailable: "images.priceUnavailable",
  "not-configured": "images.notConfigured",
};

let pageImageServices: ImageServices | undefined;

function pageServices(): ImageServices {
  pageImageServices ??= { session: getPageImageSession() };
  return pageImageServices;
}

function statusKey(item: ImageItem): MessageKey {
  if (item.status === "not-charged" && item.notCharged === "CONTENT_REFUSED") {
    return "images.state.notChargedRefused";
  }
  return STATUS_VIEW[item.status].key;
}

function PriceLine({ quote }: { readonly quote: QuoteView }): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p className={styles.price} data-state={quote.kind}>
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  return (
    <p className={styles.price} data-state="ready">
      {t("images.price", {
        model: quote.model,
        cents: quote.quote.priceUsdCents.toString(),
        ckb: formatCkb(quote.quote.priceShannons),
        fee: formatCkb(quote.quote.feeShannons),
      })}
      {quote.isSimulated ? <span className={styles.tag}>{t("images.priceSimulated")}</span> : null}
    </p>
  );
}

function ImageEntry(props: {
  readonly item: ImageItem;
  readonly onCheckAgain: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { item } = props;
  const view = STATUS_VIEW[item.status];
  const isAlert = view.tone === "refused" || view.tone === "unknown";
  const code = item.notCharged ?? item.refusal ?? "";
  const amount = formatCkb(item.holdShannons ?? 0n);
  const { receipt } = item;
  return (
    <li className={styles.message} data-state={item.status}>
      <p className={styles.prompt}>{item.prompt}</p>
      {item.imageUrl === undefined ? null : (
        <img
          className={own.picture}
          src={item.imageUrl}
          alt={t("images.alt", { prompt: item.prompt })}
        />
      )}
      {item.isSimulated ? <span className={styles.tag}>{t("images.simulated")}</span> : null}
      <div
        className={classNames(styles.status, TONE_CLASSES[view.tone])}
        role={isAlert ? "alert" : "status"}
      >
        <p>{t(statusKey(item), { amount, code })}</p>
        {CAN_CHECK_AGAIN.has(item.status) ? (
          <button type="button" className={styles.secondary} onClick={props.onCheckAgain}>
            {t("images.checkAgain")}
          </button>
        ) : null}
      </div>
      {receipt === undefined ? null : (
        <p className={styles.receipt} data-receipt="">
          {t("images.receipt", {
            cents: receipt.priceUsdCents.toString(),
            ckb: formatCkb(receipt.priceShannons),
            fee: formatCkb(receipt.feeShannons),
            hash: receipt.paymentHash,
            time: new Date(receipt.paidAtMs).toLocaleString(),
          })}
        </p>
      )}
    </li>
  );
}

export function ImagesScreen({
  services = pageServices(),
}: { readonly services?: ImageServices } = {}): JSX.Element {
  const { t } = useI18n();
  const { session } = services;
  const state = useImageSessionState(session);
  const [prompt, setPrompt] = useState("");
  const { quote, funds } = state;
  const canSend = quote.kind === "ready" && !state.hasPending && prompt.trim() !== "";

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("images.title"), brand: BRAND_NAME });
  }, [t]);

  const onSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (!canSend) return;
    setPrompt("");
    void session.send(prompt);
  };

  return (
    <section className={styles.screen}>
      <h1 className={styles.title} tabIndex={-1}>
        {t("images.title")}
      </h1>
      <p className={styles.lead}>{t("images.empty")}</p>
      {funds === undefined ? null : (
        <p className={styles.balance} data-balance="">
          {t("images.balance", { amount: formatCkb(funds.inChannelShannons) })}
        </p>
      )}
      {funds === undefined || funds.heldShannons === 0n ? null : (
        <p className={own.held} data-held="">
          {t("images.held", { amount: formatCkb(funds.heldShannons) })}
        </p>
      )}
      <ol className={styles.messages} aria-label={t("images.gallery")}>
        {state.items.map((item) => (
          <ImageEntry key={item.id} item={item} onCheckAgain={() => void session.checkAgain()} />
        ))}
      </ol>
      <form className={styles.form} onSubmit={onSubmit}>
        <label className={styles.field}>
          <span className={styles.label}>{t("images.prompt")}</span>
          <textarea
            className={styles.input}
            name="prompt"
            rows={3}
            value={prompt}
            onChange={(event) => {
              setPrompt(event.target.value);
            }}
          />
        </label>
        <PriceLine quote={quote} />
        <button type="submit" className={styles.button} disabled={!canSend}>
          {t("images.send")}
        </button>
      </form>
    </section>
  );
}

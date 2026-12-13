import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";
import type { QuoteView } from "#src/chat/chat-session.ts";
import type { ImageItem, ImageSession, ImageStatus } from "#src/images/image-session.ts";
import { getPageImageSession, useImageSessionState } from "#src/images/use-image-session.ts";
import { classNames } from "#src/class-names.ts";
import { Composer } from "#src/components/composer.tsx";
import { Icon } from "#src/components/icon.tsx";
import { Spinner } from "#src/components/loader.tsx";
import { LogoMark } from "#src/components/logo.tsx";
import { Popover } from "#src/components/popover.tsx";
import { ReceiptButton } from "#src/components/receipt.tsx";
import { fileNameOf } from "#src/documents/markdown-blocks.ts";
import { Select } from "#src/components/select.tsx";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/chat-screen.module.css";
import own from "#src/screens/images-screen.module.css";

export type ImageServices = { readonly session: ImageSession };

type Tone = "paid" | "pending" | "unknown" | "refused";

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/** The name a saved picture gets: its description, made safe, and the type it came in. */
const imageFileName = (prompt: string, type: string | undefined): string =>
  fileNameOf(prompt, EXTENSIONS[type ?? ""] ?? "png");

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

function PriceChip({ quote }: { readonly quote: QuoteView }): JSX.Element {
  const { t } = useI18n();
  if (quote.kind !== "ready") {
    return (
      <p
        className={classNames(styles.price, quote.kind !== "loading" && styles.priceOff)}
        data-state={quote.kind}
      >
        {quote.kind === "loading" && <Spinner size={12} />}
        {t(QUOTE_KEYS[quote.kind])}
      </p>
    );
  }
  return (
    <div className={styles.price} data-state="ready">
      <span className={styles.priceValue}>
        {t("images.priceShort", { cents: formatUsdMicrosAsCents(quote.quote.priceUsdMicros) })}
      </span>
      <Popover label={t("images.priceInfo")} icon="info" isIconOnly placement="up">
        <p>
          {t("images.price", {
            model: quote.model,
            cents: formatUsdMicrosAsCents(quote.quote.priceUsdMicros),
            ckb: formatCkb(quote.quote.priceShannons),
            fee: formatCkb(quote.quote.feeShannons),
          })}
        </p>
        {quote.isSimulated ? (
          <span className={styles.tag}>{t("images.priceSimulated")}</span>
        ) : null}
      </Popover>
    </div>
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
  const isMaking = view.tone === "pending";
  return (
    <li className={own.card} data-state={item.status}>
      <div className={classNames(own.frame, isMaking && own.making)}>
        {item.imageUrl === undefined ? (
          <LogoMark size={48} mood={isMaking ? "think" : "idle"} className={own.placeholder} />
        ) : (
          <img
            className={own.picture}
            src={item.imageUrl}
            alt={t("images.alt", { prompt: item.prompt })}
          />
        )}
        {item.isSimulated ? (
          <span className={classNames(styles.tag, own.badge)}>{t("images.simulated")}</span>
        ) : null}
      </div>
      <div className={own.body}>
        <p className={own.prompt}>{item.prompt}</p>
        <div
          className={classNames(styles.status, TONE_CLASSES[view.tone])}
          role={isAlert ? "alert" : "status"}
        >
          <p>{t(statusKey(item), { amount, code })}</p>
          {CAN_CHECK_AGAIN.has(item.status) ? (
            <button type="button" className={styles.checkAgain} onClick={props.onCheckAgain}>
              <Icon name="refresh" size={14} />
              {t("images.checkAgain")}
            </button>
          ) : null}
        </div>
        <div className={own.actions}>
          {item.imageUrl === undefined ? null : (
            <a
              className={own.save}
              href={item.imageUrl}
              download={imageFileName(item.prompt, item.imageType)}
              data-action="save-image"
            >
              <Icon name="withdraw" size={15} />
              {t("images.save")}
            </a>
          )}
          {item.receipt === undefined ? null : <ReceiptButton receipt={item.receipt} />}
        </div>
      </div>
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { quote, funds } = state;
  const canSend = quote.kind === "ready" && !state.hasPending && prompt.trim() !== "";

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("images.title"), brand: BRAND_NAME });
  }, [t]);

  const send = (): void => {
    if (!canSend) return;
    setPrompt("");
    void session.send(prompt);
  };

  return (
    <section className={styles.screen}>
      <h1 className={styles.srTitle} tabIndex={-1}>
        {t("images.title")}
      </h1>
      {state.items.length === 0 ? (
        <div className={styles.hero}>
          <span className={own.heroArt} aria-hidden="true">
            <Icon name="images" size={34} />
          </span>
          <p className={styles.heroTitle}>{t("images.hero")}</p>
          <p className={styles.heroLead}>{t("images.empty")}</p>
        </div>
      ) : (
        <ol className={own.gallery} aria-label={t("images.gallery")}>
          {state.items.map((item) => (
            <ImageEntry key={item.id} item={item} onCheckAgain={() => void session.checkAgain()} />
          ))}
        </ol>
      )}
      <div className={styles.dock}>
        <Composer
          label={t("images.prompt")}
          placeholder={t("images.placeholder")}
          value={prompt}
          onChange={setPrompt}
          onSubmit={send}
          canSend={canSend}
          sendLabel={t("images.send")}
          tooLongMessage={(over) => t("composer.tooLong", { over: String(over) })}
          sendIcon="sparkle"
          textareaRef={textareaRef}
        >
          {quote.kind === "ready" && quote.quotes.length > 1 ? (
            <Select
              label={t("images.model")}
              value={quote.model}
              options={quote.quotes.map((listed) => ({
                value: listed.model,
                label: listed.model,
                hint: t("images.priceShort", {
                  cents: formatUsdMicrosAsCents(listed.priceUsdMicros),
                }),
              }))}
              onChange={(model) => {
                session.selectModel(model);
              }}
              icon="sparkle"
              placement="up"
              isCompact
            />
          ) : null}
          <PriceChip quote={quote} />
        </Composer>
        <div className={own.funds}>
          {funds === undefined ? null : (
            <p className={styles.balance} data-balance="">
              <Icon name="wallet" size={14} />
              {t("images.balance", { amount: formatCkb(funds.inChannelShannons) })}
            </p>
          )}
          {funds === undefined || funds.heldShannons === 0n ? null : (
            <p className={own.held} data-held="">
              <Icon name="lock" size={14} />
              {t("images.held", { amount: formatCkb(funds.heldShannons) })}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

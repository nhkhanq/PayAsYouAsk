import { Button, Input } from "antd";
import { formatUsdMicrosAsCents } from "@payasyouask/core";
import { useEffect, useRef, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import {
  makeCreditImage,
  type CreditImagePaid,
  type CreditUseOutcome,
} from "#src/features/credit/credit-client.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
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
} from "#src/features/credit/ui/credit-screen.tsx";
import styles from "#src/features/credit/ui/credit-screen.module.css";

type ImageState =
  | { readonly kind: "idle" }
  | { readonly kind: "making" }
  | {
      readonly kind: "done";
      readonly outcome: CreditUseOutcome<CreditImagePaid>;
      readonly imageUrl: string | undefined;
    };

export function CreditImagesScreen({
  services = pageServices(),
}: { readonly services?: CreditServices } = {}): JSX.Element {
  const { t } = useI18n();
  useDocumentTitle("images.title");
  const { fetchFn, keyStore } = services;
  const quotes = useCreditQuotes(fetchFn);
  const [state, setState] = useState<ImageState>({ kind: "idle" });
  const imageUrl = useRef<string | undefined>(undefined);

  useEffect(
    () => () => {
      if (imageUrl.current !== undefined) URL.revokeObjectURL(imageUrl.current);
    },
    [],
  );
  const stored = keyStore.read();
  const creditKey = "ok" in stored ? stored.ok?.creditKey : undefined;
  const quote =
    quotes !== undefined && "ok" in quotes
      ? quotes.ok.find((each) => each.kind === "image")
      : undefined;

  async function make(prompt: string): Promise<void> {
    if (creditKey === undefined || quote === undefined) return;
    setState({ kind: "making" });
    const outcome = await makeCreditImage(fetchFn, creditKey, { model: quote.model, prompt });
    if (imageUrl.current !== undefined) URL.revokeObjectURL(imageUrl.current);
    imageUrl.current = "paid" in outcome ? URL.createObjectURL(outcome.paid.image) : undefined;
    setState({ kind: "done", outcome, imageUrl: imageUrl.current });
  }

  return (
    <section className={styles.screen}>
      <h1 className={styles.title} tabIndex={-1}>
        {t("images.title")}
      </h1>
      <HeldBy />
      <p className={styles.lead}>{t("images.empty")}</p>
      {creditKey === undefined && <NeedCredit />}
      {quotes !== undefined && quote === undefined && (
        <p className={styles.note}>{t("credit.pricesUnavailable")}</p>
      )}
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          const prompt = new FormData(event.currentTarget).get("prompt");
          if (typeof prompt === "string" && prompt.trim() !== "") void make(prompt);
        }}
      >
        <label className={styles.label} htmlFor="credit-image-prompt">
          {t("credit.images.promptLabel")}
        </label>
        <Input.TextArea id="credit-image-prompt" name="prompt" required />
        {quote !== undefined && (
          <p className={styles.note} data-price={quote.priceUsdMicros.toString()}>
            {t("credit.price", {
              model: quote.model,
              cents: formatUsdMicrosAsCents(quote.priceUsdMicros),
            })}
          </p>
        )}
        <Button
          type="primary"
          htmlType="submit"
          disabled={creditKey === undefined || quote === undefined || state.kind === "making"}
        >
          {t("credit.images.make")}
        </Button>
      </form>
      {state.kind === "making" && (
        <Result tone="pending" data-state="making">
          <p className={styles.resultText}>{t("credit.images.making")}</p>
        </Result>
      )}
      {state.kind === "done" && <ImageOutcome outcome={state.outcome} imageUrl={state.imageUrl} />}
    </section>
  );
}

function ImageOutcome(props: {
  readonly outcome: CreditUseOutcome<CreditImagePaid>;
  readonly imageUrl: string | undefined;
}): JSX.Element {
  const { outcome, imageUrl } = props;
  if ("notCharged" in outcome) return <NotCharged code={outcome.notCharged} />;
  if ("unconfirmed" in outcome) return <Unconfirmed />;
  return <DeliveredImage paid={outcome.paid} imageUrl={imageUrl} />;
}

function DeliveredImage(props: {
  readonly paid: CreditImagePaid;
  readonly imageUrl: string | undefined;
}): JSX.Element {
  const { t } = useI18n();
  const { paid, imageUrl: url } = props;

  return (
    <Result tone="paid" data-state="delivered">
      {url !== undefined && <img className={styles.image} src={url} alt={t("credit.images.alt")} />}
      <p className={styles.resultText}>
        {t("credit.images.delivered", { cents: formatUsdMicrosAsCents(paid.chargedUsdMicros) })}
      </p>
      {paid.isSimulated && <p className={styles.note}>{t("credit.images.simulated")}</p>}
    </Result>
  );
}

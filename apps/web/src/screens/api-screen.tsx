import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/class-names.ts";
import { Icon } from "#src/components/icon.tsx";
import { PageHeader } from "#src/components/page-header.tsx";
import { SERVICE_PROXY_PATH } from "#src/chat/service-config.ts";
import {
  ENDPOINTS,
  SAMPLE_IDS,
  SAMPLE_LABELS,
  sampleOf,
  serviceBaseUrl,
  type SampleId,
} from "#src/developers/api-samples.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { isDocumentModel } from "#src/chat/service-client.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import styles from "#src/screens/api-screen.module.css";

type ListedQuote = {
  readonly model: string;
  readonly kind: string;
  readonly priceUsdMicros: bigint;
  readonly totalShannons: bigint;
};

const STEPS: readonly MessageKey[] = [
  "api.step.ask",
  "api.step.pay",
  "api.step.prove",
  "api.step.read",
];

const ENDPOINT_KEYS: Readonly<Record<string, MessageKey>> = {
  "/v1/quotes": "api.endpoint.quotes",
  "/v1/chat": "api.endpoint.chat",
  "/v1/images": "api.endpoint.images",
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const amountOf = (value: unknown): bigint | undefined =>
  typeof value === "string" && /^\d{1,30}$/.test(value) ? BigInt(value) : undefined;

export function readQuotes(body: unknown): ListedQuote[] {
  if (!isRecord(body) || !Array.isArray(body.quotes)) return [];
  const listed: ListedQuote[] = [];
  for (const quote of body.quotes as unknown[]) {
    if (!isRecord(quote) || typeof quote.model !== "string" || typeof quote.kind !== "string") {
      continue;
    }
    const priceUsdMicros = amountOf(quote.priceUsdMicros);
    const totalShannons = amountOf(quote.totalShannons);
    if (priceUsdMicros === undefined || totalShannons === undefined) continue;
    listed.push({ model: quote.model, kind: quote.kind, priceUsdMicros, totalShannons });
  }
  return listed;
}

function useQuotes(): ListedQuote[] | "loading" | "unavailable" {
  const [quotes, setQuotes] = useState<ListedQuote[] | "loading" | "unavailable">("loading");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${SERVICE_PROXY_PATH}/v1/quotes`, { signal: controller.signal })
      .then((response) => response.json())
      .then((body: unknown) => {
        const listed = readQuotes(body);
        setQuotes(listed.length === 0 ? "unavailable" : listed);
      })
      .catch(() => {
        // Converted to a note: the rest of the page does not need the prices.
        if (!controller.signal.aborted) setQuotes("unavailable");
      });
    return () => {
      controller.abort();
    };
  }, []);
  return quotes;
}

function CopyButton({ text }: { readonly text: string }): JSX.Element {
  const { t } = useI18n();
  const [isCopied, setIsCopied] = useState(false);
  return (
    <button
      type="button"
      className={styles.copy}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setIsCopied(true);
          setTimeout(() => {
            setIsCopied(false);
          }, 1500);
        });
      }}
    >
      <Icon name={isCopied ? "check" : "copy"} size={14} />
      {t(isCopied ? "api.copied" : "api.copy")}
    </button>
  );
}

const kindKeyOf = (kind: string, model: string): MessageKey => {
  if (kind === "image") return "api.kind.image";
  return isDocumentModel(model) ? "api.kind.document" : "api.kind.chat";
};

export function ApiScreen(): JSX.Element {
  const { t } = useI18n();
  const base = serviceBaseUrl(window.location.origin);
  const quotes = useQuotes();
  const [sample, setSample] = useState<SampleId>("typescript");
  const code = sampleOf(sample, base);

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("api.title"), brand: BRAND_NAME });
  }, [t]);

  return (
    <section className={styles.screen}>
      <PageHeader title={t("api.title")} lead={t("api.lead")} icon="code" />

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.base")}</h2>
        <div className={styles.baseRow}>
          <code className={styles.base} translate="no">
            {base}
          </code>
          <CopyButton text={base} />
        </div>
        <p className={styles.note}>{t("api.noKey")}</p>
      </div>

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.howTitle")}</h2>
        <ol className={styles.steps}>
          {STEPS.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ol>
        <p className={styles.note}>{t("api.unknownRule")}</p>
      </div>

      <div className={styles.card}>
        <div className={styles.sampleHead}>
          <h2 className={styles.heading}>{t("api.samples")}</h2>
          <div className={styles.tabs} role="tablist" aria-label={t("api.samples")}>
            {SAMPLE_IDS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={sample === id}
                className={classNames(styles.tab, sample === id && styles.tabOn)}
                onClick={() => {
                  setSample(id);
                }}
              >
                {SAMPLE_LABELS[id]}
              </button>
            ))}
          </div>
        </div>
        <div className={styles.codeWrap}>
          <pre className={styles.code} translate="no">
            <code>{code}</code>
          </pre>
          <div className={styles.codeCopy}>
            <CopyButton text={code} />
          </div>
        </div>
        <p className={styles.note}>{t("api.agentNote")}</p>
      </div>

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.endpoints")}</h2>
        <ul className={styles.endpoints}>
          {ENDPOINTS.map((endpoint) => (
            <li key={endpoint.path}>
              <code className={styles.method} data-method={endpoint.method}>
                {endpoint.method}
              </code>
              <code translate="no">{endpoint.path}</code>
              <span className={styles.endpointNote}>
                {t(ENDPOINT_KEYS[endpoint.path] ?? "api.endpoint.chat")}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.models")}</h2>
        <p className={styles.note}>{t("api.documentNote")}</p>
        {quotes === "loading" ? (
          <p className={styles.note}>{t("api.modelsLoading")}</p>
        ) : quotes === "unavailable" ? (
          <p className={styles.note}>{t("api.modelsUnavailable")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>{t("api.col.model")}</th>
                <th>{t("api.col.kind")}</th>
                <th>{t("api.col.price")}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={quote.model}>
                  <td translate="no">{quote.model}</td>
                  <td>{t(kindKeyOf(quote.kind, quote.model))}</td>
                  <td>
                    {t("api.priceCell", {
                      cents: formatUsdMicrosAsCents(quote.priceUsdMicros),
                      ckb: formatCkb(quote.totalShannons),
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

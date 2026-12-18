import { formatCkb, formatUsdMicrosAsCents } from "@payasyouask/core";
import { Alert, Collapse, Segmented, Tag } from "antd";
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { CodeBlock, CopyButton } from "#src/features/developers/ui/code-block.tsx";
import { PageHeader } from "#src/shared/ui/page-header.tsx";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import {
  cliExample,
  ENDPOINTS,
  fullExample,
  SAMPLE_IDS,
  SAMPLE_LABELS,
  SAMPLE_LANGUAGES,
  serviceBaseUrl,
  STEP_IDS,
  stepSamples,
  type SampleId,
  type StepId,
} from "#src/features/developers/api-samples.ts";
import type { Language } from "#src/features/developers/highlight.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { isAppModel, isDocumentModel } from "#src/shared/api/service-client.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/developers/ui/api-screen.module.css";

type ListedQuote = {
  readonly model: string;
  readonly kind: string;
  readonly priceUsdMicros: bigint;
  readonly totalShannons: bigint;
};

const STEP_COPY: Readonly<Record<StepId, { title: MessageKey; body: MessageKey }>> = {
  ask: { title: "api.step.ask.title", body: "api.step.ask.body" },
  pay: { title: "api.step.pay.title", body: "api.step.pay.body" },
  confirm: { title: "api.step.confirm.title", body: "api.step.confirm.body" },
  read: { title: "api.step.read.title", body: "api.step.read.body" },
};

const CLI_EXITS: readonly { readonly code: string; readonly key: MessageKey }[] = [
  { code: "0", key: "api.cli.exit0" },
  { code: "2", key: "api.cli.exit2" },
  { code: "3", key: "api.cli.exit3" },
];

const SHELL: Language = "shell";
const TYPESCRIPT: Language = "typescript";
const SHELL_LABEL = "Shell";
const FULL_FILE = "ask.ts";
const FULL_PANEL = "full";
const METHOD_COLORS: Readonly<Record<string, string>> = { GET: "cyan", POST: "gold" };
const DEFAULT_COLOR = "default";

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
        if (!controller.signal.aborted) setQuotes("unavailable");
      });
    return () => {
      controller.abort();
    };
  }, []);
  return quotes;
}

const kindKeyOf = (kind: string, model: string): MessageKey => {
  if (kind === "image") return "api.kind.image";
  if (isAppModel(model)) return "api.kind.app";
  return isDocumentModel(model) ? "api.kind.document" : "api.kind.chat";
};

export function ApiScreen(): JSX.Element {
  const { t } = useI18n();
  const base = serviceBaseUrl(window.location.origin);
  const quotes = useQuotes();
  const [sample, setSample] = useState<SampleId>("typescript");
  const steps = stepSamples(sample, base);
  const full = fullExample(base);

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("api.title"), brand: BRAND_NAME });
  }, [t]);

  return (
    <section className={styles.screen}>
      <PageHeader title={t("api.title")} lead={t("api.lead")} />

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
        <div className={styles.sampleHead}>
          <div>
            <h2 className={styles.heading}>{t("api.quickstart")}</h2>
            <p className={styles.note}>{t("api.quickstartLead")}</p>
          </div>
          <Segmented<SampleId>
            aria-label={t("api.language")}
            value={sample}
            options={SAMPLE_IDS.map((id) => ({ value: id, label: SAMPLE_LABELS[id] }))}
            onChange={setSample}
          />
        </div>
        <ol className={styles.steps}>
          {STEP_IDS.map((id) => {
            const step = steps[id];
            return (
              <li key={id} className={styles.step}>
                <h3 className={styles.stepTitle}>{t(STEP_COPY[id].title)}</h3>
                <p className={styles.stepBody}>{t(STEP_COPY[id].body)}</p>
                <CodeBlock
                  code={step.code}
                  language={SAMPLE_LANGUAGES[sample]}
                  label={sample === "typescript" ? SAMPLE_LABELS.typescript : SHELL_LABEL}
                />
                {step.result === undefined ? null : (
                  <CodeBlock
                    code={step.result.code}
                    language={step.result.language}
                    label={t("api.response")}
                    isResult
                  />
                )}
                {id === "confirm" ? (
                  <Alert type="warning" showIcon title={t("api.unknownRule")} />
                ) : null}
              </li>
            );
          })}
        </ol>
        <Collapse
          className={classNames(styles.full)}
          items={[
            {
              key: FULL_PANEL,
              label: t("api.fullTitle"),
              children: (
                <div className={styles.fullBody}>
                  <CodeBlock code={full} language={TYPESCRIPT} label={FULL_FILE} />
                  <p className={styles.note}>{t("api.agentNote")}</p>
                </div>
              ),
            },
          ]}
        />
      </div>

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.cliTitle")}</h2>
        <p className={styles.note}>{t("api.cliLead")}</p>
        <CodeBlock code={cliExample(base)} language={SHELL} label={SHELL_LABEL} />
        <dl className={styles.exits}>
          {CLI_EXITS.map((exit) => (
            <div key={exit.code} className={styles.exit}>
              <dt>
                <Tag>{exit.code}</Tag>
              </dt>
              <dd>{t(exit.key)}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className={styles.card}>
        <h2 className={styles.heading}>{t("api.endpoints")}</h2>
        <ul className={styles.endpoints}>
          {ENDPOINTS.map((endpoint) => (
            <li key={endpoint.path}>
              <Tag
                color={METHOD_COLORS[endpoint.method] ?? DEFAULT_COLOR}
                className={classNames(styles.method)}
              >
                {endpoint.method}
              </Tag>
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
                <th>{t("api.col.price")}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map((quote) => (
                <tr key={quote.model}>
                  <td>
                    <span translate="no">{quote.model}</span>
                    <small>{t(kindKeyOf(quote.kind, quote.model))}</small>
                  </td>
                  <td>
                    <span>
                      {t("api.priceCents", { cents: formatUsdMicrosAsCents(quote.priceUsdMicros) })}
                    </span>
                    <small>{t("api.priceTotal", { ckb: formatCkb(quote.totalShannons) })}</small>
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

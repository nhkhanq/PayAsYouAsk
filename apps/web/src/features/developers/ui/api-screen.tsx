import { formatUsdMicrosAsCents } from "@payasyouask/core";
import { Segmented, Typography } from "antd";
import { useEffect, useState } from "react";
import type { JSX, ReactNode } from "react";
import { classNames } from "#src/shared/lib/class-names.ts";
import { CodeBlock, CopyButton } from "#src/features/developers/ui/code-block.tsx";
import { PriceTable } from "#src/features/developers/ui/price-table.tsx";
import { RequestFlow } from "#src/features/developers/ui/request-flow.tsx";
import { readListedPrices, type ListedPrices } from "#src/features/developers/listed-prices.ts";
import { AUTO_MODEL } from "#src/shared/api/service-client.ts";
import { SERVICE_PROXY_PATH } from "#src/shared/api/service-config.ts";
import {
  cliExample,
  ENDPOINTS,
  fullExample,
  SAMPLE_IDS,
  SAMPLE_LABELS,
  SAMPLE_LANGUAGES,
  serviceBaseUrl,
  STEP_CALLS,
  STEP_IDS,
  stepSamples,
  type SampleId,
  type StepId,
} from "#src/features/developers/api-samples.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import styles from "#src/features/developers/ui/api-screen.module.css";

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

const FULL_FILE = "ask.ts";
const CLI_LABEL = "agent-cli";

const ENDPOINT_KEYS: Readonly<Record<string, MessageKey>> = {
  "/v1/quotes": "api.endpoint.quotes",
  "/v1/chat": "api.endpoint.chat",
  "/v1/images": "api.endpoint.images",
};

const SECTIONS = [
  { id: "quickstart", key: "api.quickstart" },
  { id: "cli", key: "api.cliTitle" },
  { id: "endpoints", key: "api.endpoints" },
  { id: "prices", key: "api.prices" },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

function usePrices(): ListedPrices | "loading" | "unavailable" {
  const [prices, setPrices] = useState<ListedPrices | "loading" | "unavailable">("loading");
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${SERVICE_PROXY_PATH}/v1/quotes`, { signal: controller.signal })
      .then((response) => response.json())
      .then((body: unknown) => {
        const listed = readListedPrices(body);
        setPrices(listed.chat.length + listed.media.length === 0 ? "unavailable" : listed);
      })
      .catch(() => {
        if (!controller.signal.aborted) setPrices("unavailable");
      });
    return () => {
      controller.abort();
    };
  }, []);
  return prices;
}

function Section(props: {
  readonly id: SectionId;
  readonly title: string;
  readonly intro?: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <section id={props.id} className={styles.section} aria-labelledby={`${props.id}-title`}>
      <div className={styles.text}>
        <h2 id={`${props.id}-title`} className={styles.heading}>
          {props.title}
        </h2>
        {props.intro}
      </div>
      <div className={styles.body}>{props.children}</div>
    </section>
  );
}

export function ApiScreen(): JSX.Element {
  const { t } = useI18n();
  const base = serviceBaseUrl(window.location.origin);
  const prices = usePrices();
  const [sample, setSample] = useState<SampleId>("typescript");
  const steps = stepSamples(sample, base);
  const auto =
    typeof prices === "string"
      ? undefined
      : prices.chat.find((row) => row.model === AUTO_MODEL)?.message;

  useEffect(() => {
    document.title = t("app.documentTitle", { screen: t("api.title"), brand: BRAND_NAME });
  }, [t]);

  return (
    <div className={styles.screen}>
      <header className={styles.hero}>
        <div className={styles.intro}>
          <Typography.Title level={1} className={classNames(styles.title)} tabIndex={-1}>
            {t("api.hero")}
          </Typography.Title>
          <p className={styles.lead}>{t("api.lead")}</p>
          <div className={styles.base}>
            <span className={styles.baseLabel} id="api-base">
              {t("api.base")}
            </span>
            <div className={styles.baseField}>
              <code aria-labelledby="api-base" translate="no">
                {base}
              </code>
              <CopyButton text={base} />
            </div>
            <p className={styles.note}>{t("api.noKey")}</p>
          </div>
        </div>
        <RequestFlow
          cents={auto === undefined ? undefined : formatUsdMicrosAsCents(auto.usdMicros)}
        />
      </header>

      <nav className={styles.contents} aria-label={t("api.contents")}>
        {SECTIONS.map(({ id, key }) => (
          <a
            key={id}
            href={`#${id}`}
            onClick={(event) => {
              event.preventDefault();
              document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
            }}
          >
            {t(key)}
          </a>
        ))}
      </nav>

      <section id="quickstart" className={styles.quickstart} aria-labelledby="quickstart-title">
        <div className={styles.quickstartHead}>
          <div className={styles.text}>
            <h2 id="quickstart-title" className={styles.heading}>
              {t("api.quickstart")}
            </h2>
            <p className={styles.paragraph}>{t("api.quickstartLead")}</p>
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
            const { code, result } = steps[id];
            return (
              <li key={id} className={styles.step}>
                <div className={styles.stepText}>
                  <h3 className={styles.stepTitle}>{t(STEP_COPY[id].title)}</h3>
                  <p className={styles.paragraph}>{t(STEP_COPY[id].body)}</p>
                  {id === "confirm" ? (
                    <p className={styles.warning} role="note">
                      {t("api.unknownRule")}
                    </p>
                  ) : null}
                </div>
                <CodeBlock
                  code={code}
                  language={SAMPLE_LANGUAGES[sample]}
                  label={STEP_CALLS[id]}
                  {...(result === undefined ? {} : { result })}
                />
              </li>
            );
          })}
        </ol>
        <div className={styles.whole}>
          <div className={styles.stepText}>
            <h3 className={styles.stepTitle}>{t("api.fullTitle")}</h3>
            <p className={styles.paragraph}>{t("api.agentNote")}</p>
          </div>
          <CodeBlock
            code={fullExample(base)}
            language={SAMPLE_LANGUAGES.typescript}
            label={FULL_FILE}
            isLong
          />
        </div>
      </section>

      <Section
        id="cli"
        title={t("api.cliTitle")}
        intro={<p className={styles.paragraph}>{t("api.cliLead")}</p>}
      >
        <CodeBlock code={cliExample(base)} language={SAMPLE_LANGUAGES.curl} label={CLI_LABEL} />
        <table className={styles.exits}>
          <caption>{t("api.cli.exits")}</caption>
          <tbody>
            {CLI_EXITS.map((exit) => (
              <tr key={exit.code}>
                <th scope="row">{exit.code}</th>
                <td>{t(exit.key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <Section id="endpoints" title={t("api.endpoints")}>
        <ul className={styles.endpoints}>
          {ENDPOINTS.map((endpoint) => (
            <li key={endpoint.path}>
              <code translate="no">
                <span data-method={endpoint.method}>{endpoint.method}</span> {endpoint.path}
              </code>
              <span>{t(ENDPOINT_KEYS[endpoint.path] ?? "api.endpoint.chat")}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="prices"
        title={t("api.models")}
        intro={<p className={styles.paragraph}>{t("api.documentNote")}</p>}
      >
        {typeof prices === "string" ? (
          <p className={styles.note} role="status">
            {t(prices === "loading" ? "api.modelsLoading" : "api.modelsUnavailable")}
          </p>
        ) : (
          <PriceTable prices={prices} />
        )}
      </Section>
    </div>
  );
}

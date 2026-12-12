import { formatUsdMicrosAsCents, parseVoucherCode } from "@payasyouask/core";
import { useEffect, useRef, useState } from "react";
import type { JSX, SubmitEvent } from "react";
import { getCredit, type CreditView, type GetCreditResult } from "#src/credit/credit-client.ts";
import type { CreditKeyRestoreCode } from "#src/credit/credit-key-store.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { redeemToCredit, type RedeemCreditRefusalCode } from "#src/reseller-client.ts";
import { routeHref } from "#src/routes.ts";
import {
  HeldBy,
  pageServices,
  Result,
  useDocumentTitle,
  type CreditServices,
  type Tone,
} from "#src/screens/credit-screen.tsx";
import styles from "#src/screens/credit-screen.module.css";
import { PageHeader } from "#src/components/page-header.tsx";

type RedeemRequest = { readonly code: string; readonly accountId: string };

type RedeemRefusal = RedeemCreditRefusalCode | "RESELLER_UNAVAILABLE" | "RESELLER_NOT_CONFIGURED";

type Message = {
  readonly tone: Tone;
  readonly state: string;
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string>>;
  readonly code?: string;
};

const working: Message = { tone: "pending", state: "working", key: "credit.redeem.working" };

function refused(code: RedeemRefusal): Message {
  return { tone: "refused", state: "refused", key: `credit.redeem.${code}`, code };
}

function keyRefused(code: CreditKeyRestoreCode): Message {
  return { tone: "refused", state: "key-refused", key: `credit.key.${code}`, code };
}

function formField(form: HTMLFormElement, name: string): string {
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value.trim() : "";
}

export function CreditWalletScreen({
  services = pageServices(),
}: { readonly services?: CreditServices } = {}): JSX.Element {
  const { t } = useI18n();
  useDocumentTitle("wallet.title");
  const { fetchFn, keyStore, resellerUrl, pending } = services;
  const [stored, setStored] = useState(() => keyStore.read());
  const [credit, setCredit] = useState<GetCreditResult | undefined>(undefined);
  const [redeem, setRedeem] = useState<Message | undefined>(undefined);
  // In memory only: "Check again" resends exactly this, so a voucher is never paid twice.
  const [unconfirmed, setUnconfirmed] = useState<RedeemRequest | undefined>(undefined);
  const prefill = useRef<string | undefined>(undefined);
  const codeInput = useRef<HTMLInputElement | null>(null);
  const creditKey = "ok" in stored ? stored.ok?.creditKey : undefined;

  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (creditKey === undefined) return undefined;
    let isCurrent = true;
    void getCredit(fetchFn, creditKey).then((next) => {
      if (isCurrent) setCredit(next);
    });
    return () => {
      isCurrent = false;
    };
  }, [fetchFn, creditKey, reloads]);

  useEffect(() => {
    const code = pending.take();
    if (code === undefined) return;
    prefill.current = code;
    if (codeInput.current !== null) codeInput.current.value = code;
  }, [pending]);

  async function send(request: RedeemRequest): Promise<void> {
    if (resellerUrl === undefined) return;
    setRedeem(working);
    const result = await redeemToCredit(fetchFn, resellerUrl, request);
    setUnconfirmed("unconfirmed" in result ? request : undefined);
    if ("credited" in result) {
      const { valueUsdCents, balanceUsdMicros } = result.credited;
      setRedeem({
        tone: "paid",
        state: "credited",
        key: "credit.redeem.credited",
        params: {
          cents: valueUsdCents.toString(),
          balance: formatUsdMicrosAsCents(balanceUsdMicros, "down"),
        },
      });
      setReloads((count) => count + 1);
      return;
    }
    if ("unconfirmed" in result) {
      setRedeem({ tone: "unknown", state: "unconfirmed", key: "credit.redeem.unconfirmed" });
      return;
    }
    setRedeem(refused("refuse" in result ? result.refuse : "RESELLER_UNAVAILABLE"));
  }

  function start(code: string): void {
    if (resellerUrl === undefined) {
      setRedeem(refused("RESELLER_NOT_CONFIGURED"));
      return;
    }
    const parsed = parseVoucherCode(code);
    if ("refuse" in parsed) {
      setRedeem(refused(parsed.refuse));
      return;
    }
    const created = keyStore.readOrCreate();
    if ("refuse" in created) {
      setRedeem(keyRefused(created.refuse));
      return;
    }
    setStored(created);
    void send({ code, accountId: created.ok.accountId });
  }

  const isWorking = redeem?.state === "working";

  return (
    <section className={styles.screen}>
      <PageHeader title={t("wallet.title")} />
      <HeldBy />
      {"ok" in stored && (
        <CreditBalance credit={creditKey === undefined ? { noCredit: true } : credit} />
      )}
      <section className={styles.section} aria-labelledby="credit-redeem-title">
        <h2 className={styles.heading} id="credit-redeem-title">
          {t("credit.redeem.title")}
        </h2>
        {redeem !== undefined && (
          <Result tone={redeem.tone} data-state={redeem.state} data-code={redeem.code}>
            <p className={styles.resultText}>
              {t(redeem.key, { brand: BRAND_NAME, ...redeem.params })}
            </p>
            {unconfirmed !== undefined && (
              <button
                className={styles.button}
                type="button"
                data-action="check-again"
                onClick={() => void send(unconfirmed)}
              >
                {t("credit.redeem.checkAgain")}
              </button>
            )}
          </Result>
        )}
        {unconfirmed === undefined && (
          <form
            className={styles.form}
            onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
              event.preventDefault();
              start(formField(event.currentTarget, "code"));
            }}
          >
            <label className={styles.label} htmlFor="credit-voucher-code">
              {t("redeem.codeLabel")}
            </label>
            <input
              ref={(input) => {
                codeInput.current = input;
                if (input !== null && input.value === "" && prefill.current !== undefined) {
                  input.value = prefill.current;
                }
              }}
              className={styles.input}
              id="credit-voucher-code"
              name="code"
              autoComplete="off"
              spellCheck={false}
              translate="no"
              required
            />
            <button className={styles.button} type="submit" disabled={isWorking}>
              {t("credit.redeem.submit")}
            </button>
          </form>
        )}
      </section>
      <CreditKeySection
        services={services}
        stored={stored}
        onRestored={(next) => {
          setStored(next);
        }}
      />
      <p>{t("credit.keyLoss")}</p>
      <p>{t("node.credit.howTo")}</p>
      <p>
        <a className={styles.link} href={routeHref("credit")}>
          {t("credit.learnMore")}
        </a>
      </p>
    </section>
  );
}

function CreditBalance({ credit }: { readonly credit: GetCreditResult | undefined }): JSX.Element {
  const { t } = useI18n();
  if (credit === undefined) return <p className={styles.balance} aria-busy="true" />;
  if ("noCredit" in credit) {
    return (
      <p className={styles.lead} data-balance="none">
        {t("credit.noCredit")}
      </p>
    );
  }
  if ("unavailable" in credit) {
    return (
      <Result tone="unknown" data-state="balance-unavailable">
        <p className={styles.resultText}>{t("credit.balanceUnavailable")}</p>
      </Result>
    );
  }
  return <CreditDetails view={credit.ok} />;
}

function CreditDetails({ view }: { readonly view: CreditView }): JSX.Element {
  const { t } = useI18n();
  const cents = (usdMicros: bigint): string => formatUsdMicrosAsCents(usdMicros);
  const balance = formatUsdMicrosAsCents(view.balanceUsdMicros, "down");
  return (
    <div className={styles.section}>
      <p className={styles.balance} data-balance={balance}>
        {t("credit.balance", { cents: balance })}
      </p>
      {view.reservedUsdMicros > 0n && (
        <p className={styles.note}>
          {t("credit.reserved", { cents: cents(view.reservedUsdMicros) })}
        </p>
      )}
      <p className={styles.note}>{t("credit.cap", { cents: view.capUsdCents.toString() })}</p>
      {view.isSimulated && <p className={styles.note}>{t("credit.simulated")}</p>}
      {view.history.length > 0 && (
        <section className={styles.section} id="credit-history" aria-labelledby="credit-history-h">
          <h2 className={styles.heading} id="credit-history-h">
            {t("credit.historyTitle")}
          </h2>
          <ul className={styles.history}>
            {[...view.history].reverse().map((entry, index) => (
              <li className={styles.historyItem} key={`${String(entry.atMs)}-${String(index)}`}>
                <span>
                  {entry.kind === "topup"
                    ? t("credit.history.topup", { cents: cents(entry.amountUsdMicros) })
                    : entry.model === undefined
                      ? t("credit.history.useNoModel", { cents: cents(entry.amountUsdMicros) })
                      : t("credit.history.use", {
                          model: entry.model,
                          cents: cents(entry.amountUsdMicros),
                        })}
                </span>
                <time className={styles.note} dateTime={new Date(entry.atMs).toISOString()}>
                  {new Date(entry.atMs).toLocaleString()}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function CreditKeySection(props: {
  readonly services: CreditServices;
  readonly stored: ReturnType<CreditServices["keyStore"]["read"]>;
  readonly onRestored: (next: ReturnType<CreditServices["keyStore"]["read"]>) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const { services, stored, onRestored } = props;
  const [isShown, setIsShown] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [refusal, setRefusal] = useState<CreditKeyRestoreCode | undefined>(undefined);

  if ("refuse" in stored) {
    return (
      <Result tone="refused" data-state="key-refused" data-code={stored.refuse}>
        <p className={styles.resultText}>{t(`credit.key.${stored.refuse}`)}</p>
      </Result>
    );
  }

  const current = stored.ok;
  if (current !== undefined) {
    return (
      <section className={styles.section} aria-labelledby="credit-key-title">
        <h2 className={styles.heading} id="credit-key-title">
          {t("credit.key.title")}
        </h2>
        {isShown && (
          <p className={styles.creditKey} translate="no" aria-label={t("credit.key.label")}>
            {current.creditKey}
          </p>
        )}
        <div className={styles.actions}>
          <button
            className={styles.button}
            type="button"
            onClick={() => {
              setIsShown(true);
            }}
          >
            {t("credit.key.show")}
          </button>
          <button
            className={styles.button}
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(current.creditKey).then(
                () => {
                  setIsCopied(true);
                },
                // Recovered: "Show key" lets the user copy it by hand.
                () => {
                  setIsShown(true);
                },
              );
            }}
          >
            {t(isCopied ? "credit.key.copied" : "credit.key.copy")}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.section} aria-labelledby="credit-restore-title">
      <h2 className={styles.heading} id="credit-restore-title">
        {t("credit.key.restoreTitle")}
      </h2>
      <p className={styles.note}>{t("credit.key.restoreLead")}</p>
      {refusal !== undefined && (
        <Result tone="refused" data-state="key-refused" data-code={refusal}>
          <p className={styles.resultText}>{t(`credit.key.${refusal}`)}</p>
        </Result>
      )}
      <form
        className={styles.form}
        onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
          event.preventDefault();
          const restored = services.keyStore.restore(formField(event.currentTarget, "creditKey"));
          if ("refuse" in restored) {
            setRefusal(restored.refuse);
            return;
          }
          setRefusal(undefined);
          onRestored(restored);
        }}
      >
        <label className={styles.label} htmlFor="credit-key-restore">
          {t("credit.key.label")}
        </label>
        <input
          className={styles.input}
          id="credit-key-restore"
          name="creditKey"
          autoComplete="off"
          spellCheck={false}
          translate="no"
          required
        />
        <button className={styles.button} type="submit">
          {t("credit.key.restore")}
        </button>
      </form>
    </section>
  );
}

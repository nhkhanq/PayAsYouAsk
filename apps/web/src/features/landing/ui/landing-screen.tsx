import { Button } from "antd";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, JSX, PointerEvent, RefObject } from "react";
import { Icon } from "#src/shared/ui/icon.tsx";
import { LogoMark, Wordmark } from "#src/shared/ui/logo.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";
import { BRAND_NAME } from "#src/shared/i18n/brand.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { routeHref } from "#src/shared/routes.ts";
import styles from "#src/features/landing/ui/landing-screen.module.css";

type Step = {
  readonly id: "voucher" | "channel" | "ask";
  readonly title: MessageKey;
  readonly body: MessageKey;
};

const STEPS: readonly Step[] = [
  { id: "voucher", title: "landing.how.voucher.title", body: "landing.how.voucher.body" },
  { id: "channel", title: "landing.how.channel.title", body: "landing.how.channel.body" },
  { id: "ask", title: "landing.how.ask.title", body: "landing.how.ask.body" },
];

const FEATURES: readonly { readonly title: MessageKey; readonly body: MessageKey }[] = [
  { title: "landing.why.own.title", body: "landing.why.own.body" },
  { title: "landing.why.perUse.title", body: "landing.why.perUse.body" },
  { title: "landing.why.images.title", body: "landing.why.images.body" },
  { title: "landing.why.noCrypto.title", body: "landing.why.noCrypto.body" },
  { title: "landing.why.receipts.title", body: "landing.why.receipts.body" },
  { title: "landing.why.limits.title", body: "landing.why.limits.body" },
];

const MARQUEE: readonly MessageKey[] = [
  "landing.marquee.noCard",
  "landing.marquee.noSubscription",
  "landing.marquee.perMessage",
  "landing.marquee.delivered",
  "landing.marquee.yourKeys",
  "landing.marquee.localMoney",
  "landing.marquee.receipts",
  "landing.marquee.browser",
];

type Hop = { readonly name: MessageKey; readonly hint: MessageKey };

const NODES: readonly Hop[] = [
  { name: "landing.fiber.you", hint: "landing.fiber.youHint" },
  { name: "landing.fiber.reseller", hint: "landing.fiber.resellerHint" },
  { name: "landing.fiber.service", hint: "landing.fiber.serviceHint" },
];

const LINKS: readonly Hop[] = [
  { name: "landing.fiber.link.channel", hint: "landing.fiber.link.channelHint" },
  { name: "landing.fiber.link.route", hint: "landing.fiber.link.routeHint" },
];

const STATS: readonly { readonly value: MessageKey; readonly hint: MessageKey }[] = [
  { value: "landing.fiber.stat.speed", hint: "landing.fiber.stat.speedHint" },
  { value: "landing.fiber.stat.hops", hint: "landing.fiber.stat.hopsHint" },
  { value: "landing.fiber.stat.cards", hint: "landing.fiber.stat.cardsHint" },
];

const SECTION_LINKS: readonly { readonly id: string; readonly key: MessageKey }[] = [
  { id: "how", key: "landing.nav.how" },
  { id: "why", key: "landing.nav.why" },
  { id: "fiber", key: "landing.nav.fiber" },
];

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function delay(index: number, stepMs = 80): CSSProperties {
  return { "--delay": `${String(index * stepMs)}ms` } as CSSProperties;
}

function useLandingMotion(rootRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const targets = [...root.querySelectorAll<HTMLElement>("[data-reveal]")];
    const isStill = prefersReducedMotion() || typeof IntersectionObserver === "undefined";
    let observer: IntersectionObserver | undefined;
    if (isStill) {
      for (const target of targets) target.dataset.shown = "";
    } else {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            (entry.target as HTMLElement).dataset.shown = "";
            observer?.unobserve(entry.target);
          }
        },
        { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
      );
      for (const target of targets) observer.observe(target);
    }

    let frame = 0;
    function paint(): void {
      frame = 0;
      if (root === null) return;
      root.style.setProperty("--scroll", String(Math.round(window.scrollY)));
      root.toggleAttribute("data-scrolled", window.scrollY > 12);
    }
    function schedule(): void {
      if (frame === 0) frame = requestAnimationFrame(paint);
    }
    paint();
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
    };
  }, [rootRef]);
}

function useActiveStep(stepRefs: RefObject<(HTMLLIElement | null)[]>): number {
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = stepRefs.current.indexOf(entry.target as HTMLLIElement);
          if (index >= 0) setActive(index);
        }
      },
      { rootMargin: "-45% 0px -45% 0px" },
    );
    for (const step of stepRefs.current) if (step !== null) observer.observe(step);
    return () => {
      observer.disconnect();
    };
  }, [stepRefs]);
  return active;
}

function spotlight(event: PointerEvent<HTMLElement>): void {
  const card = (event.target as Element).closest<HTMLElement>("[data-spot]");
  if (card === null) return;
  const box = card.getBoundingClientRect();
  card.style.setProperty("--x", `${String(event.clientX - box.left)}px`);
  card.style.setProperty("--y", `${String(event.clientY - box.top)}px`);
}

function scrollToSection(id: string): void {
  document
    .getElementById(id)
    ?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
}

function StepScreen({ step }: { readonly step: Step["id"] }): JSX.Element {
  const { t } = useI18n();
  if (step === "voucher") {
    return (
      <div className={styles.appScreen}>
        <span className={styles.screenTitle}>{t("landing.mock.redeemTitle")}</span>
        <span className={styles.screenLabel}>{t("landing.mock.voucher")}</span>
        <span className={styles.field} translate="no">
          {t("landing.mock.voucherCode")}
        </span>
        <span className={styles.fakeButton}>{t("landing.mock.redeem")}</span>
        <span className={styles.screenHint}>{t("landing.mock.voucherHint")}</span>
      </div>
    );
  }
  if (step === "channel") {
    return (
      <div className={styles.appScreen}>
        <span className={styles.balanceCard}>
          <span className={styles.screenLabel}>{t("landing.mock.inChannel")}</span>
          <strong>{t("landing.mock.balance")}</strong>
        </span>
        <ol className={styles.checklist}>
          <li data-state="done">
            <span className={styles.tick}>
              <Icon name="check" size={12} />
            </span>
            {t("landing.mock.redeemed")}
          </li>
          <li data-state="busy">
            <span className={styles.tick}>
              <Icon name="check" size={12} />
            </span>
            <span className={styles.checkText}>
              {t("landing.mock.opening")}
              <span className={styles.bar}>
                <span />
              </span>
            </span>
          </li>
          <li data-state="next">
            <span className={styles.tick}>
              <Icon name="check" size={12} />
            </span>
            {t("landing.mock.ready")}
          </li>
        </ol>
      </div>
    );
  }
  return (
    <div className={classNames(styles.appScreen, styles.chatScreen)}>
      <span className={styles.mine}>{t("landing.mock.question")}</span>
      <span className={styles.reply}>{t("landing.mock.answer")}</span>
      <span className={styles.meta}>
        <span className={styles.paidTag}>{t("landing.mock.paid")}</span>
        <span>{t("landing.mock.price")}</span>
      </span>
      <span className={styles.miniComposer}>
        {t("landing.mock.placeholder")}
        <span className={styles.miniSend}>
          <Icon name="send" size={14} />
        </span>
      </span>
    </div>
  );
}

function Phone({ step }: { readonly step: Step["id"] }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.phone} aria-hidden="true">
      <div className={styles.phoneGlass}>
        <span className={styles.statusBar}>
          <span>{t("landing.mock.time")}</span>
          <span className={styles.island} />
          <span className={styles.signal}>
            <span />
            <span />
            <span />
            <span className={styles.battery} />
          </span>
        </span>
        <span className={styles.appBar}>
          <LogoMark size={20} hasSpark={false} />
          {BRAND_NAME}
        </span>
        <div key={step} className={styles.phoneScreen}>
          <StepScreen step={step} />
        </div>
        <span className={styles.homeBar} />
      </div>
      <span className={styles.phoneTag}>{t("landing.mock.example")}</span>
    </div>
  );
}

function ProductShot(): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.heroArt} aria-hidden="true">
      <span className={styles.glow} />
      <div className={styles.shot}>
        <div className={styles.shotBar}>
          <span className={styles.shotBrand}>
            <LogoMark size={22} hasSpark={false} />
            <Wordmark />
          </span>
          <span className={styles.shotBalance}>{t("landing.shot.balance")}</span>
        </div>
        <div className={styles.shotBody}>
          <span className={styles.mine}>{t("landing.mock.question")}</span>
          <div className={styles.shotReply}>
            <LogoMark size={24} hasSpark={false} />
            <div className={styles.shotAnswer}>
              <span>{t("landing.shot.intro")}</span>
              <ul className={styles.shotList}>
                <li>{t("landing.shot.day1")}</li>
                <li>{t("landing.shot.day2")}</li>
              </ul>
              <span className={styles.shotActions}>
                <span className={styles.shotPaid}>
                  <Icon name="check" size={12} />
                  {t("landing.mock.paid")}
                </span>
                <Icon name="copy" size={14} />
                <span className={styles.shotReceipt}>
                  <Icon name="receipt" size={12} />
                  {t("landing.shot.receipt")}
                </span>
              </span>
            </div>
          </div>
        </div>
        <div className={styles.shotComposer}>
          <span className={styles.shotPlaceholder}>{t("landing.mock.placeholder")}</span>
          <span className={styles.shotTools}>
            <span className={styles.shotAdd}>
              <Icon name="plus" size={14} />
            </span>
            <span className={styles.shotModel}>{t("landing.shot.model")}</span>
            <span className={styles.miniSend}>
              <Icon name="send" size={14} />
            </span>
          </span>
        </div>
      </div>
      <span className={styles.shotTag}>{t("landing.mock.example")}</span>
    </div>
  );
}

function Route(): JSX.Element {
  const { t } = useI18n();
  return (
    <ol className={styles.route}>
      {NODES.map((node, index) => {
        const link = LINKS[index];
        return (
          <li key={node.name} className={styles.hop} data-reveal="" style={delay(index, 140)}>
            <span className={styles.node}>
              <span className={styles.nodeName}>{t(node.name, { brand: BRAND_NAME })}</span>
              <span className={styles.nodeHint}>{t(node.hint)}</span>
            </span>
            {link === undefined ? null : (
              <span className={styles.link}>
                <span className={styles.linkName}>{t(link.name)}</span>
                <span className={styles.arrow} />
                <span className={styles.linkHint}>{t(link.hint)}</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function LandingScreen(): JSX.Element {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const active = useActiveStep(stepRefs);
  const activeStep = STEPS[active]?.id ?? "voucher";
  useLandingMotion(rootRef);

  useEffect(() => {
    document.title = t("landing.documentTitle", { brand: BRAND_NAME });
  }, [t]);

  const start = (
    <a className={styles.primary} href={routeHref("chat")}>
      {t("landing.cta")}
      <Icon name="arrowRight" size={18} />
    </a>
  );

  return (
    <div className={styles.landing} ref={rootRef}>
      <div className={styles.backdrop} aria-hidden="true">
        <span className={styles.blobA} />
        <span className={styles.blobB} />
        <span className={styles.blobC} />
        <span className={styles.grid} />
      </div>

      <header className={styles.header}>
        <a className={styles.brand} href={routeHref("home")}>
          <LogoMark size={32} hasSpark={false} />
          <Wordmark />
        </a>
        <nav className={styles.sections} aria-label={t("landing.nav.label")}>
          {SECTION_LINKS.map((link) => (
            <Button
              key={link.id}
              type="text"
              shape="round"
              onClick={() => {
                scrollToSection(link.id);
              }}
            >
              {t(link.key, { brand: BRAND_NAME })}
            </Button>
          ))}
        </nav>
        <Button
          type="primary"
          shape="round"
          href={routeHref("chat")}
          className={classNames(styles.headerCta)}
        >
          {t("landing.cta")}
        </Button>
      </header>

      <main className={styles.main}>
        <section className={styles.hero}>
          <div className={styles.heroText}>
            <p className={styles.eyebrow} data-reveal="" style={delay(0)}>
              <span className={styles.pulse} />
              {t("landing.hero.eyebrow")}
            </p>
            <h1 className={styles.heroTitle}>
              <span data-reveal="" style={delay(1, 120)}>
                {t("landing.hero.title1")}
              </span>
              <span className={styles.gradientText} data-reveal="" style={delay(2, 120)}>
                {t("landing.hero.title2")}
              </span>
            </h1>
            <p className={styles.heroLead} data-reveal="" style={delay(4)}>
              {t("landing.hero.lead")}
            </p>
            <div className={styles.heroActions} data-reveal="" style={delay(5)}>
              {start}
              <Button
                size="large"
                shape="round"
                className={classNames(styles.secondary)}
                onClick={() => {
                  scrollToSection("how");
                }}
              >
                {t("landing.hero.secondary")}
              </Button>
            </div>
          </div>

          <ProductShot />
        </section>

        <section className={styles.marquee} aria-label={t("landing.marquee.label")}>
          {[0, 1].map((row) => (
            <div key={row} className={classNames(styles.track, row === 1 && styles.reverse)}>
              {[0, 1].map((copy) => (
                <ul key={copy} className={styles.trackList} aria-hidden={copy === 1 || row === 1}>
                  {MARQUEE.map((key) => (
                    <li key={key}>{t(key)}</li>
                  ))}
                </ul>
              ))}
            </div>
          ))}
        </section>

        <section className={styles.how} id="how" aria-labelledby="how-title">
          <div className={styles.sectionHead} data-reveal="">
            <p className={styles.kicker}>{t("landing.how.eyebrow")}</p>
            <h2 id="how-title" className={styles.sectionTitle}>
              {t("landing.how.title")}
            </h2>
          </div>
          <div className={styles.story}>
            <ol className={styles.steps}>
              {STEPS.map((step, index) => (
                <li
                  key={step.id}
                  ref={(element) => {
                    stepRefs.current[index] = element;
                  }}
                  className={classNames(styles.step, index === active && styles.activeStep)}
                  data-reveal=""
                >
                  <span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")}</span>
                  <h3 className={styles.stepTitle}>{t(step.title)}</h3>
                  <p className={styles.stepBody}>{t(step.body)}</p>
                  <div className={styles.stepPhone}>
                    <Phone step={step.id} />
                  </div>
                </li>
              ))}
            </ol>
            <div className={styles.stage}>
              <Phone step={activeStep} />
            </div>
          </div>
        </section>

        <section className={styles.why} id="why" aria-labelledby="why-title">
          <div className={styles.sectionHead} data-reveal="">
            <p className={styles.kicker}>{t("landing.why.eyebrow", { brand: BRAND_NAME })}</p>
            <h2 id="why-title" className={styles.sectionTitle}>
              {t("landing.why.title")}
            </h2>
          </div>
          <ul className={styles.bento} onPointerMove={spotlight}>
            {FEATURES.map((feature, index) => (
              <li
                key={feature.title}
                className={styles.feature}
                data-spot=""
                data-reveal=""
                style={delay(index)}
              >
                <span className={styles.featureIndex}>{String(index + 1).padStart(2, "0")}</span>
                <h3 className={styles.featureTitle}>{t(feature.title)}</h3>
                <p className={styles.featureBody}>{t(feature.body)}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className={styles.fiber} id="fiber" aria-labelledby="fiber-title">
          <div className={styles.fiberPanel}>
            <div className={styles.sectionHead} data-reveal="">
              <p className={styles.kicker}>{t("landing.fiber.eyebrow")}</p>
              <h2 id="fiber-title" className={styles.sectionTitle}>
                {t("landing.fiber.title")}
              </h2>
              <p className={styles.fiberBody}>{t("landing.fiber.body")}</p>
            </div>
            <Route />
            <dl className={styles.stats} aria-label={t("landing.fiber.statsLabel")}>
              {STATS.map((stat, index) => (
                <div key={stat.value} className={styles.stat} data-reveal="" style={delay(index)}>
                  <dt className={styles.statHint}>{t(stat.hint)}</dt>
                  <dd className={styles.statValue}>{t(stat.value)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className={styles.final} aria-labelledby="final-title">
          <div className={styles.finalPanel} data-reveal="">
            <LogoMark size={72} hasSpark={false} />
            <h2 id="final-title" className={styles.finalTitle}>
              {t("landing.final.title")}
            </h2>
            <p className={styles.finalBody}>{t("landing.final.body")}</p>
            {start}
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerBrand}>
          <LogoMark size={28} hasSpark={false} />
          <Wordmark />
          <span className={styles.footerTagline}>{t("landing.footer.tagline")}</span>
        </div>
        <p className={styles.footerNotice}>{t("landing.footer.notice")}</p>
        <nav className={styles.footerLinks} aria-label={BRAND_NAME}>
          <Button type="link" href={routeHref("help")}>
            {t("landing.footer.help")}
          </Button>
          <Button type="link" href={routeHref("redeem")}>
            {t("landing.footer.redeem")}
          </Button>
        </nav>
      </footer>
    </div>
  );
}

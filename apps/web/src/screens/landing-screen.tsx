import { Button } from "antd";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, JSX, PointerEvent, RefObject } from "react";
import { Icon } from "#src/components/icon.tsx";
import type { IconName } from "#src/components/icon.tsx";
import { LogoMark, Wordmark } from "#src/components/logo.tsx";
import { classNames } from "#src/class-names.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { routeHref } from "#src/routes.ts";
import styles from "#src/screens/landing-screen.module.css";

type Step = {
  readonly id: "voucher" | "channel" | "ask";
  readonly icon: IconName;
  readonly title: MessageKey;
  readonly body: MessageKey;
};

const STEPS: readonly Step[] = [
  {
    id: "voucher",
    icon: "ticket",
    title: "landing.how.voucher.title",
    body: "landing.how.voucher.body",
  },
  {
    id: "channel",
    icon: "bolt",
    title: "landing.how.channel.title",
    body: "landing.how.channel.body",
  },
  { id: "ask", icon: "chat", title: "landing.how.ask.title", body: "landing.how.ask.body" },
];

const FEATURES: readonly {
  readonly icon: IconName;
  readonly title: MessageKey;
  readonly body: MessageKey;
}[] = [
  { icon: "shield", title: "landing.why.own.title", body: "landing.why.own.body" },
  { icon: "chat", title: "landing.why.perUse.title", body: "landing.why.perUse.body" },
  { icon: "images", title: "landing.why.images.title", body: "landing.why.images.body" },
  { icon: "ticket", title: "landing.why.noCrypto.title", body: "landing.why.noCrypto.body" },
  { icon: "receipt", title: "landing.why.receipts.title", body: "landing.why.receipts.body" },
  { icon: "sliders", title: "landing.why.limits.title", body: "landing.why.limits.body" },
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

const NETWORK: readonly { readonly name: MessageKey; readonly hint: MessageKey }[] = [
  { name: "landing.fiber.you", hint: "landing.fiber.youHint" },
  { name: "landing.fiber.reseller", hint: "landing.fiber.resellerHint" },
  { name: "landing.fiber.service", hint: "landing.fiber.serviceHint" },
];

const NETWORK_ICONS: readonly IconName[] = ["wallet", "bolt", "sparkle"];

const STATS: readonly { readonly value: MessageKey; readonly hint: MessageKey }[] = [
  { value: "landing.fiber.stat.speed", hint: "landing.fiber.stat.speedHint" },
  { value: "landing.fiber.stat.hops", hint: "landing.fiber.stat.hopsHint" },
  { value: "landing.fiber.stat.cards", hint: "landing.fiber.stat.cardsHint" },
];

const GAZE_X = 3.2;
const GAZE_Y = 2.4;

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

// Reveals sections as they scroll in, tracks the scroll for parallax, and turns the mascot's
// eyes toward the pointer. Everything is shown at once where motion is reduced.
function useLandingMotion(
  rootRef: RefObject<HTMLDivElement | null>,
  gazeRef: RefObject<HTMLDivElement | null>,
): void {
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
    let pointer: { x: number; y: number } | undefined;
    function paint(): void {
      frame = 0;
      if (root === null) return;
      root.style.setProperty("--scroll", String(Math.round(window.scrollY)));
      root.toggleAttribute("data-scrolled", window.scrollY > 12);
      const gaze = gazeRef.current;
      if (pointer === undefined || gaze === null) return;
      const box = gaze.getBoundingClientRect();
      const dx = (pointer.x - (box.left + box.width / 2)) / (window.innerWidth / 2);
      const dy = (pointer.y - (box.top + box.height / 2)) / (window.innerHeight / 2);
      const clamp = (value: number): number => Math.max(-1, Math.min(1, value));
      gaze.style.setProperty("--look-x", `${(clamp(dx) * GAZE_X).toFixed(2)}px`);
      gaze.style.setProperty("--look-y", `${(clamp(dy) * GAZE_Y).toFixed(2)}px`);
    }
    function schedule(): void {
      if (frame === 0) frame = requestAnimationFrame(paint);
    }
    function onPointer(event: globalThis.PointerEvent): void {
      pointer = { x: event.clientX, y: event.clientY };
      schedule();
    }
    paint();
    window.addEventListener("scroll", schedule, { passive: true });
    if (!isStill) window.addEventListener("pointermove", onPointer, { passive: true });
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("pointermove", onPointer);
    };
  }, [rootRef, gazeRef]);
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
      <div className={styles.mockVoucher}>
        <span className={styles.mockTicket}>
          <Icon name="ticket" size={28} />
        </span>
        <span className={styles.mockLabel}>{t("landing.mock.voucher")}</span>
        <span className={styles.mockCode} translate="no">
          {t("landing.mock.voucherCode")}
        </span>
        <span className={styles.mockHint}>{t("landing.mock.voucherHint")}</span>
      </div>
    );
  }
  if (step === "channel") {
    return (
      <div className={styles.mockChannel}>
        <span className={styles.mockRing}>
          <LogoMark size={64} mood="think" />
        </span>
        <span className={styles.mockLabel}>{t("landing.mock.opening")}</span>
        <span className={styles.mockBar}>
          <span />
        </span>
        <span className={styles.mockReady}>
          <Icon name="check" size={16} />
          {t("landing.mock.ready")}
        </span>
      </div>
    );
  }
  return (
    <div className={styles.mockChat}>
      <span className={styles.mockMine}>{t("landing.mock.question")}</span>
      <span className={styles.mockReply}>
        <LogoMark size={26} mood="blink" />
        <span>{t("landing.mock.answer")}</span>
      </span>
      <span className={styles.mockPaid}>
        <Icon name="check" size={14} />
        {t("landing.mock.paid")}
      </span>
    </div>
  );
}

function Phone({ step }: { readonly step: Step["id"] }): JSX.Element {
  const { t } = useI18n();
  return (
    <div className={styles.phone} aria-hidden="true">
      <span className={styles.phoneNotch} />
      <span className={styles.phoneTag}>{t("landing.mock.example")}</span>
      <div key={step} className={styles.phoneScreen}>
        <StepScreen step={step} />
      </div>
    </div>
  );
}

export function LandingScreen(): JSX.Element {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const gazeRef = useRef<HTMLDivElement>(null);
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const active = useActiveStep(stepRefs);
  const activeStep = STEPS[active]?.id ?? "voucher";
  useLandingMotion(rootRef, gazeRef);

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
          <LogoMark size={32} mood="blink" />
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

          <div className={styles.heroArt} aria-hidden="true">
            <span className={styles.halo} />
            <span className={styles.orbit} />
            <span className={styles.orbitInner} />
            <div className={styles.mascot} ref={gazeRef}>
              <LogoMark size={220} mood="blink" />
            </div>
            <span className={classNames(styles.chip, styles.chipA)}>
              <Icon name="check" size={16} />
              {t("landing.hero.chip.paid")}
            </span>
            <span className={classNames(styles.chip, styles.chipB)}>
              <Icon name="images" size={16} />
              {t("landing.hero.chip.delivered")}
            </span>
            <span className={classNames(styles.chip, styles.chipC)}>
              <Icon name="wallet" size={16} />
              {t("landing.hero.chip.channel")}
            </span>
            <span className={classNames(styles.chip, styles.chipD)}>
              <Icon name="receipt" size={16} />
              {t("landing.hero.chip.receipt")}
            </span>
          </div>
        </section>

        <section className={styles.marquee} aria-label={t("landing.marquee.label")}>
          {[0, 1].map((row) => (
            <div key={row} className={classNames(styles.track, row === 1 && styles.reverse)}>
              {[0, 1].map((copy) => (
                <ul key={copy} className={styles.trackList} aria-hidden={copy === 1 || row === 1}>
                  {MARQUEE.map((key) => (
                    <li key={key}>
                      <Icon name="sparkle" size={16} />
                      {t(key)}
                    </li>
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
                  <span className={styles.stepIcon}>
                    <Icon name={step.icon} size={22} />
                  </span>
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
                <span className={styles.featureIcon}>
                  <Icon name={feature.icon} size={22} />
                </span>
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
            <ol className={styles.network}>
              {NETWORK.map((node, index) => (
                <li
                  key={node.name}
                  className={styles.node}
                  data-reveal=""
                  style={delay(index, 140)}
                >
                  <span className={styles.nodeIcon}>
                    <Icon name={NETWORK_ICONS[index] ?? "sparkle"} size={24} />
                  </span>
                  <span className={styles.nodeName}>{t(node.name, { brand: BRAND_NAME })}</span>
                  <span className={styles.nodeHint}>{t(node.hint)}</span>
                </li>
              ))}
            </ol>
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
            <LogoMark size={88} mood="blink" />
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
          <LogoMark size={28} />
          <Wordmark />
          <span className={styles.footerTagline}>{t("landing.footer.tagline")}</span>
        </div>
        <p className={styles.footerNotice}>
          <Icon name="flask" size={14} />
          {t("landing.footer.notice")}
        </p>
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

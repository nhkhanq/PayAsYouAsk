import { useEffect, useRef } from "react";
import type { JSX, MouseEvent, ReactNode } from "react";
import styles from "#src/components/app-shell.module.css";
import { DropMark } from "#src/components/drop-mark.tsx";
import { LanguageSwitch } from "#src/components/language-switch.tsx";
import { NavIcon } from "#src/components/nav-icons.tsx";
import { NodeStatus } from "#src/components/node-status.tsx";
import { classNames } from "#src/class-names.ts";
import { BRAND_NAME } from "#src/i18n/brand.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { useNodeStatus } from "#src/node/use-node-status.ts";
import { NAV_ROUTES, routeHref } from "#src/routes.ts";
import type { NavRouteId, RouteId } from "#src/routes.ts";

const NAV_KEYS: Readonly<Record<NavRouteId, MessageKey>> = {
  chat: "nav.chat",
  images: "nav.images",
  wallet: "nav.wallet",
  help: "nav.help",
};

type AppShellProps = {
  readonly route: RouteId;
  readonly children: ReactNode;
};

export function AppShell({ route, children }: AppShellProps): JSX.Element {
  const { t, locales, names } = useI18n();
  const nodeStatus = useNodeStatus();
  const mainRef = useRef<HTMLElement>(null);
  const previousRoute = useRef(route);

  // Moving focus on the first render would make the skip link the second Tab stop.
  useEffect(() => {
    if (previousRoute.current === route) {
      return;
    }
    previousRoute.current = route;
    mainRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [route]);

  // A plain #main link would change the hash, and the hash is the route.
  function skipToContent(event: MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault();
    mainRef.current?.focus();
  }

  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#main" onClick={skipToContent}>
        {t("app.skipToContent")}
      </a>
      <header className={styles.header}>
        <div className={styles.brand}>
          <DropMark />
          <span className={styles.wordmark} translate="no">
            {BRAND_NAME}
          </span>
        </div>
        <nav className={styles.nav} aria-label={t("nav.label")}>
          <ul className={styles.navList}>
            {NAV_ROUTES.map((id) => (
              <li key={id} className={styles.navItem}>
                <a
                  className={classNames(styles.navLink, id === route && styles.current)}
                  href={routeHref(id)}
                  aria-current={id === route ? "page" : undefined}
                >
                  <NavIcon route={id} />
                  <span>{t(NAV_KEYS[id])}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.tools}>
          <LanguageSwitch locales={locales} names={names} />
        </div>
      </header>
      <main className={styles.main} id="main" ref={mainRef} tabIndex={-1}>
        <NodeStatus status={nodeStatus} />
        {children}
        <p className={styles.notice} role="note">
          {t("app.notice")}
        </p>
      </main>
    </div>
  );
}

import { formatCkb } from "@payasyouask/core";
import { ChatSidebar, NewChatIconButton } from "#src/components/chat-sidebar.tsx";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties, JSX, MouseEvent, ReactNode } from "react";
import styles from "#src/components/app-shell.module.css";
import { Icon, type IconName } from "#src/components/icon.tsx";
import { LanguageSwitch } from "#src/components/language-switch.tsx";
import { LogoMark, Wordmark, type MarkLight } from "#src/components/logo.tsx";
import { NodeStatus } from "#src/components/node-status.tsx";
import { classNames } from "#src/class-names.ts";
import { useI18n } from "#src/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/i18n/messages.ts";
import { channelFunds } from "#src/images/image-session.ts";
import type { NodeStatus as Status } from "#src/node/node-runtime.ts";
import { useNodeStatus } from "#src/node/use-node-status.ts";
import { NAV_ROUTES, routeHref } from "#src/routes.ts";
import type { NavRouteId, RouteId } from "#src/routes.ts";

const NAV: Readonly<Record<NavRouteId, { readonly key: MessageKey; readonly icon: IconName }>> = {
  chat: { key: "nav.chat", icon: "chat" },
  images: { key: "nav.images", icon: "images" },
  agent: { key: "nav.agent", icon: "bolt" },
  wallet: { key: "nav.wallet", icon: "wallet" },
  help: { key: "nav.help", icon: "help" },
};

// Where each screen sits, left to right, so a move between them slides the right way.
const ROUTE_ORDER: Readonly<Record<RouteId, number>> = {
  home: -1,
  chat: 0,
  images: 1,
  agent: 1.5,
  wallet: 2,
  redeem: 2.4,
  gift: 2.5,
  credit: 2.6,
  api: 2.8,
  help: 3,
};

// The wallet's own pages keep the wallet tab lit.
const NAV_OWNER: Readonly<Record<RouteId, NavRouteId | undefined>> = {
  home: undefined,
  chat: "chat",
  images: "images",
  agent: "agent",
  wallet: "wallet",
  redeem: "wallet",
  gift: "wallet",
  credit: undefined,
  api: undefined,
  help: "help",
};

type Direction = "none" | "forward" | "back";

export function RouteView({
  route,
  children,
}: {
  readonly route: RouteId;
  readonly children: ReactNode;
}): JSX.Element {
  const [view, setView] = useState<{ readonly route: RouteId; readonly direction: Direction }>({
    route,
    direction: "none",
  });
  if (view.route !== route) {
    setView({
      route,
      direction: ROUTE_ORDER[route] > ROUTE_ORDER[view.route] ? "forward" : "back",
    });
  }
  return (
    <div key={route} className={styles.view} data-direction={view.direction}>
      {children}
    </div>
  );
}

// Channels are listed once the node has connected; before that the balance is not known.
function balanceOf(status: Status): bigint | undefined {
  if (!("phase" in status) || status.phase === "starting") return undefined;
  if (status.channels.length === 0) return undefined;
  return channelFunds(status.channels).inChannelShannons;
}

function BalancePill({ status }: { readonly status: Status }): JSX.Element | null {
  const { t } = useI18n();
  const shannons = balanceOf(status);
  if (shannons === undefined) return null;
  return (
    <a className={styles.balance} href={routeHref("wallet")} data-shell-balance="">
      <Icon name="wallet" size={16} />
      <span key={shannons.toString()} className={styles.amount}>
        {formatCkb(shannons)}
      </span>
      <span className={styles.balanceLabel}>{t("shell.inChannel")}</span>
    </a>
  );
}

type AppShellProps = {
  readonly route: RouteId;
  readonly children: ReactNode;
};

// The node's state as the logo's spark, with the same state in words for screen readers and on hover.
function nodeLight(status: Status): { readonly light: MarkLight; readonly key: MessageKey } {
  if ("unsupported" in status) return { light: "on", key: "node.phase.credit" };
  if ("stopped" in status) return { light: "off", key: "node.phase.offline" };
  switch (status.phase) {
    case "ready":
      return { light: "on", key: "node.phase.ready" };
    case "paused":
      return { light: "off", key: "node.phase.paused" };
    default:
      return { light: "busy", key: `node.phase.${status.phase}` };
  }
}

export function AppShell({ route, children }: AppShellProps): JSX.Element {
  const { t, locales, names } = useI18n();
  const nodeStatus = useNodeStatus();
  const { light, key: lightKey } = nodeLight(nodeStatus);
  const lightText = t("node.light", { state: t(lightKey) });
  const mainRef = useRef<HTMLElement>(null);
  const owner = NAV_OWNER[route];
  const indicator: CSSProperties & { readonly "--active": string } = {
    "--active": String(owner === undefined ? -1 : NAV_ROUTES.indexOf(owner)),
  };
  const previousRoute = useRef(route);
  const hasChats = !("unsupported" in nodeStatus);
  // On a phone the pages and the saved chats live in a menu that slides in, as in other chat apps.
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [menuRoute, setMenuRoute] = useState(route);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  if (menuRoute !== route) {
    setMenuRoute(route);
    setIsMenuOpen(false);
  }
  const closeMenu = (): void => {
    setIsMenuOpen(false);
  };

  useEffect(() => {
    if (!isMenuOpen) return;
    const opener = menuButtonRef.current;
    closeButtonRef.current?.focus();
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setIsMenuOpen(false);
    };
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      opener?.focus({ preventScroll: true });
    };
  }, [isMenuOpen]);

  // Moving focus on the first render would make the skip link the second Tab stop.
  useEffect(() => {
    if (previousRoute.current === route) {
      return;
    }
    previousRoute.current = route;
    if (mainRef.current !== null) mainRef.current.scrollTop = 0;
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
      <p className={styles.notice} role="note">
        <Icon name="flask" size={14} />
        {t("app.notice")}
      </p>
      <header className={styles.header}>
        <button
          ref={menuButtonRef}
          type="button"
          className={classNames(styles.iconButton, styles.menuButton)}
          aria-label={t("nav.menu")}
          aria-expanded={isMenuOpen}
          aria-controls="app-drawer"
          onClick={() => {
            setIsMenuOpen(true);
          }}
        >
          <Icon name="menu" size={24} />
        </button>
        <a className={styles.brand} href={routeHref("home")} title={lightText}>
          <LogoMark mood={light === "on" ? "blink" : "idle"} light={light} />
          <span className={styles.brandWord}>
            <Wordmark />
          </span>
        </a>
        <span className={styles.srOnly} role="status" data-node-light={light}>
          {lightText}
        </span>
        <div className={styles.account}>
          <BalancePill status={nodeStatus} />
          {hasChats ? (
            <NewChatIconButton className={classNames(styles.iconButton, styles.headerNewChat)} />
          ) : null}
        </div>
      </header>
      <button
        type="button"
        className={styles.scrim}
        data-open={isMenuOpen ? "" : undefined}
        aria-label={t("nav.closeMenu")}
        tabIndex={-1}
        onClick={closeMenu}
      />
      <div id="app-drawer" className={styles.drawer} data-open={isMenuOpen ? "" : undefined}>
        <div className={styles.drawerTop}>
          <a className={styles.brand} href={routeHref("home")} onClick={closeMenu}>
            <LogoMark mood="idle" light={light} />
            <Wordmark />
          </a>
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.iconButton}
            aria-label={t("nav.closeMenu")}
            onClick={closeMenu}
          >
            <Icon name="close" size={22} />
          </button>
        </div>
        <nav className={styles.nav} aria-label={t("nav.label")}>
          <ul
            className={classNames(styles.navList, owner === undefined && styles.noIndicator)}
            style={indicator}
          >
            {NAV_ROUTES.map((id) => (
              <li key={id} className={styles.navItem}>
                <a
                  className={classNames(styles.navLink, id === owner && styles.current)}
                  href={routeHref(id)}
                  aria-current={id === route ? "page" : undefined}
                  onClick={closeMenu}
                >
                  <Icon name={NAV[id].icon} size={22} className={styles.navIcon} />
                  <span>{t(NAV[id].key)}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.side}>
          {hasChats ? <ChatSidebar onPick={closeMenu} /> : null}
          <a
            className={styles.sideLink}
            href={routeHref("api")}
            aria-current={route === "api" ? "page" : undefined}
            onClick={closeMenu}
          >
            <Icon name="code" size={18} />
            {t("nav.apiLink")}
          </a>
          <a className={styles.cta} href={routeHref("redeem")} onClick={closeMenu}>
            <Icon name="ticket" size={18} />
            {t("wallet.redeemLink")}
          </a>
          <LanguageSwitch locales={locales} names={names} />
        </div>
      </div>
      <main className={styles.main} id="main" ref={mainRef} tabIndex={-1}>
        <div className={styles.content}>
          <NodeStatus status={nodeStatus} placement="main" />
          {children}
        </div>
      </main>
    </div>
  );
}

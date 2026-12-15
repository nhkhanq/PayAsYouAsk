import { formatCkb } from "@payasyouask/core";
import { Button, Drawer, Layout } from "antd";
import { useEffect, useRef, useState } from "react";
import type { JSX, MouseEvent, ReactNode } from "react";
import { RecentsSidebar } from "#src/app/ui/recents-sidebar.tsx";
import {
  OpenWorkspace,
  useLeaveWorkspace,
} from "#src/features/workspaces/ui/workspace-switcher.tsx";
import styles from "#src/app/ui/app-shell.module.css";
import { Icon, type IconName } from "#src/shared/ui/icon.tsx";
import { LanguageSwitch } from "#src/app/ui/language-switch.tsx";
import { LogoMark, Wordmark, type MarkLight } from "#src/shared/ui/logo.tsx";
import { NodeStatus } from "#src/app/ui/node-status.tsx";
import { classNames } from "#src/shared/lib/class-names.ts";
import { ckbParts, formatCkbShort } from "#src/shared/lib/format-ckb-short.ts";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import type { MessageKey } from "#src/shared/i18n/messages.ts";
import { channelFunds } from "#src/features/images/image-session.ts";
import { shownBalance } from "#src/features/redeem/redeem-setup.ts";
import { getPageRedeemSetup, useRedeemSetupState } from "#src/features/redeem/use-redeem-setup.ts";
import type { NodeStatus as Status } from "#src/shared/node/node-runtime.ts";
import { useNodeStatus } from "#src/shared/node/use-node-status.ts";
import { NAV_ROUTES, routeHref } from "#src/shared/routing/routes.ts";
import type { NavRouteId, RouteId } from "#src/shared/routing/routes.ts";
import { useWorkspaces } from "#src/features/workspaces/page-workspaces.ts";
import { isPersonal } from "#src/features/workspaces/workspace.ts";

const NAV: Readonly<Record<NavRouteId, { readonly key: MessageKey; readonly icon: IconName }>> = {
  chat: { key: "nav.chat", icon: "chat" },
  images: { key: "nav.images", icon: "images" },
  agent: { key: "nav.agent", icon: "agent" },
  build: { key: "nav.build", icon: "build" },
  workspaces: { key: "nav.workspaces", icon: "folder" },
  wallet: { key: "nav.wallet", icon: "wallet" },
  help: { key: "nav.help", icon: "help" },
};

const ROUTE_ORDER: Readonly<Record<RouteId, number>> = {
  home: -1,
  chat: 0,
  images: 1,
  agent: 1.5,
  build: 1.7,
  workspaces: 1.8,
  workspace: 1.9,
  wallet: 2,
  redeem: 2.4,
  gift: 2.5,
  credit: 2.6,
  api: 2.8,
  help: 3,
};

const NAV_OWNER: Readonly<Record<RouteId, NavRouteId | undefined>> = {
  home: undefined,
  chat: "chat",
  images: "images",
  agent: "agent",
  build: "build",
  wallet: "wallet",
  redeem: "wallet",
  gift: "wallet",
  credit: undefined,
  api: undefined,
  workspace: "workspaces",
  workspaces: "workspaces",
  help: "help",
};

const WORKSPACE_ROUTES: ReadonlySet<RouteId> = new Set(["chat", "images", "agent", "build"]);

const SIDER_WIDTH = 280;
const COLLAPSED_KEY = "payasyouask.sidebarCollapsed";

function readCollapsed(): boolean {
  try {
    return globalThis.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function saveCollapsed(isCollapsed: boolean): void {
  try {
    globalThis.localStorage.setItem(COLLAPSED_KEY, isCollapsed ? "1" : "0");
  } catch {
    // Not saved: the choice holds for this visit.
  }
}
const DRAWER_WIDTH = 300;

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

function balanceOf(status: Status): bigint | undefined {
  if (!("phase" in status) || status.phase === "starting") return undefined;
  if (status.channels.length === 0) return undefined;
  return channelFunds(status.channels).inChannelShannons;
}

function BalancePill({
  status,
  onPick,
  isCompact = false,
}: {
  readonly status: Status;
  readonly onPick?: () => void;
  readonly isCompact?: boolean;
}): JSX.Element | null {
  const { t } = useI18n();
  // A voucher joining the user's channel moves the balance in the background: it stays shown.
  const shannons = shownBalance(balanceOf(status), useRedeemSetupState(getPageRedeemSetup()));
  if (shannons === undefined) return null;
  const parts = ckbParts(shannons);
  return (
    <a
      className={styles.balance}
      href={routeHref("wallet")}
      title={formatCkb(shannons)}
      data-shell-balance=""
      onClick={onPick}
    >
      <Icon name="wallet" size={16} />
      <span key={shannons.toString()} className={styles.amount}>
        {isCompact ? (
          formatCkbShort(shannons)
        ) : (
          <>
            {parts.whole}
            <span className={styles.amountFraction}>{parts.fraction}</span>
            <span className={styles.amountUnit}>{parts.unit}</span>
          </>
        )}
      </span>
      <span className={styles.balanceLabel}>{t("shell.inChannel")}</span>
    </a>
  );
}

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

function Sidebar({
  route,
  status,
  light,
  onPick,
  onCollapse,
}: {
  readonly route: RouteId;
  readonly status: Status;
  readonly light: MarkLight;
  readonly onPick?: () => void;
  readonly onCollapse?: () => void;
}): JSX.Element {
  const { t, locales, names } = useI18n();
  const { opened } = useWorkspaces();
  const leave = useLeaveWorkspace();
  const isInside = !isPersonal(opened);
  const isInWorkspace = isInside && WORKSPACE_ROUTES.has(route);
  const owner = isInWorkspace ? undefined : NAV_OWNER[route];
  const hasChats = !("unsupported" in status);
  const navIds = hasChats ? NAV_ROUTES : NAV_ROUTES.filter((id) => id !== "workspaces");
  return (
    <div className={styles.sidebar}>
      <div className={styles.sidebarTop}>
        <a className={styles.brand} href={routeHref("home")} onClick={onPick}>
          <LogoMark mood={light === "on" ? "blink" : "idle"} light={light} />
          <Wordmark />
        </a>
        {onCollapse === undefined ? null : (
          <Button
            type="text"
            shape="circle"
            className={classNames(styles.collapseButton)}
            aria-label={t("nav.collapse")}
            aria-expanded="true"
            aria-controls="app-sider"
            data-action="collapse-sidebar"
            icon={<Icon name="panel" size={20} />}
            onClick={onCollapse}
          />
        )}
      </div>
      <BalancePill status={status} {...(onPick === undefined ? {} : { onPick })} />
      <nav aria-label={t("nav.label")}>
        <ul className={styles.navList}>
          {navIds.map((id) => (
            <li key={id}>
              <Button
                type="text"
                block
                href={routeHref(id)}
                icon={<Icon name={NAV[id].icon} size={20} />}
                className={classNames(styles.navLink, id === owner && styles.current)}
                aria-current={id === route && !isInWorkspace ? "page" : undefined}
                onClick={(event) => {
                  if (isInside && WORKSPACE_ROUTES.has(id) && !leave()) {
                    event.preventDefault();
                    return;
                  }
                  onPick?.();
                }}
              >
                {t(NAV[id].key)}
              </Button>
              {id === "workspaces" ? (
                <OpenWorkspace
                  isCurrent={isInWorkspace}
                  {...(onPick === undefined ? {} : { onPick })}
                />
              ) : null}
            </li>
          ))}
        </ul>
      </nav>
      {hasChats ? (
        <RecentsSidebar route={route} {...(onPick === undefined ? {} : { onPick })} />
      ) : null}
      <div className={styles.foot}>
        <Button
          type="text"
          block
          href={routeHref("api")}
          icon={<Icon name="code" size={18} />}
          className={classNames(styles.navLink, styles.small, route === "api" && styles.current)}
          aria-current={route === "api" ? "page" : undefined}
          onClick={onPick}
        >
          {t("nav.apiLink")}
        </Button>
        <Button
          block
          href={routeHref("redeem")}
          icon={<Icon name="ticket" size={18} />}
          className={classNames(styles.cta)}
          onClick={onPick}
        >
          {t("wallet.redeemLink")}
        </Button>
        <LanguageSwitch locales={locales} names={names} />
      </div>
    </div>
  );
}

export function AppShell({
  route,
  children,
}: {
  readonly route: RouteId;
  readonly children: ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  const nodeStatus = useNodeStatus();
  const { light, key: lightKey } = nodeLight(nodeStatus);
  const lightText = t("node.light", { state: t(lightKey) });
  const mainRef = useRef<HTMLElement>(null);
  const previousRoute = useRef(route);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(readCollapsed);
  const collapse = (isNowCollapsed: boolean): void => {
    setIsCollapsed(isNowCollapsed);
    saveCollapsed(isNowCollapsed);
  };
  const [menuRoute, setMenuRoute] = useState(route);
  if (menuRoute !== route) {
    setMenuRoute(route);
    setIsMenuOpen(false);
  }
  const closeMenu = (): void => {
    setIsMenuOpen(false);
  };

  useEffect(() => {
    if (previousRoute.current === route) return;
    previousRoute.current = route;
    if (mainRef.current !== null) mainRef.current.scrollTop = 0;
    mainRef.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [route]);

  function skipToContent(event: MouseEvent<HTMLAnchorElement>): void {
    event.preventDefault();
    mainRef.current?.focus();
  }

  return (
    <Layout
      hasSider
      className={classNames(styles.shell)}
      data-collapsed={isCollapsed ? "" : undefined}
    >
      <a className={styles.skipLink} href="#main" onClick={skipToContent}>
        {t("app.skipToContent")}
      </a>
      <Layout.Sider width={SIDER_WIDTH} className={classNames(styles.sider)} id="app-sider">
        <Sidebar
          route={route}
          status={nodeStatus}
          light={light}
          onCollapse={() => {
            collapse(true);
          }}
        />
        <p className={styles.notice} role="note">
          <Icon name="flask" size={14} />
          {t("app.notice")}
        </p>
      </Layout.Sider>
      <Drawer
        open={isMenuOpen}
        onClose={closeMenu}
        placement="left"
        size={DRAWER_WIDTH}
        closable={false}
        rootClassName={classNames(styles.drawerRoot)}
        aria-label={t("nav.menu")}
        id="app-drawer"
      >
        <Sidebar route={route} status={nodeStatus} light={light} onPick={closeMenu} />
      </Drawer>
      {isCollapsed ? (
        <Button
          type="text"
          shape="circle"
          size="large"
          className={classNames(styles.expandButton)}
          aria-label={t("nav.expand")}
          aria-expanded="false"
          aria-controls="app-sider"
          data-action="expand-sidebar"
          icon={<Icon name="panel" size={20} />}
          onClick={() => {
            collapse(false);
          }}
        />
      ) : null}
      <Layout className={classNames(styles.body)}>
        <p className={classNames(styles.notice, styles.topNotice)} role="note">
          <Icon name="flask" size={14} />
          {t("app.notice")}
        </p>
        <header className={styles.header}>
          <Button
            type="text"
            shape="circle"
            size="large"
            className={classNames(styles.menuButton)}
            aria-label={t("nav.menu")}
            aria-expanded={isMenuOpen}
            aria-controls="app-drawer"
            icon={<Icon name="menu" size={22} />}
            onClick={() => {
              setIsMenuOpen(true);
            }}
          />
          <a className={styles.brand} href={routeHref("home")} title={lightText}>
            <LogoMark mood={light === "on" ? "blink" : "idle"} light={light} />
            <span className={styles.brandWord}>
              <Wordmark />
            </span>
          </a>
          <div className={styles.account}>
            <BalancePill status={nodeStatus} isCompact />
          </div>
        </header>
        <span className={styles.srOnly} role="status" data-node-light={light}>
          {lightText}
        </span>
        <main className={styles.main} id="main" ref={mainRef} tabIndex={-1}>
          <div className={styles.content} data-wide={route === "build" ? "" : undefined}>
            <NodeStatus status={nodeStatus} placement="main" />
            {children}
          </div>
        </main>
      </Layout>
    </Layout>
  );
}

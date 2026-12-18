import { useEffect, useRef } from "react";
import type { JSX } from "react";
import { AppShell, RouteView } from "#src/app/ui/app-shell.tsx";
import { NotFoundScreen } from "#src/app/ui/not-found-screen.tsx";
import { BackupPrompt, useBackupState } from "#src/features/wallet/ui/backup-prompt.tsx";
import { listenForAppLinks } from "#src/shared/address.ts";
import { I18nProvider } from "#src/shared/i18n/i18n-context.tsx";
import { listenForHandover, takeNodeHere } from "#src/shared/node/node-handover.ts";
import {
  getNodeRuntime,
  getPageNodeStore,
  PAGE_NODE_LOCK_NAME,
} from "#src/shared/node/node-runtime.ts";
import { startPageSync } from "#src/features/sync/page-sync.ts";
import { useNodeStatus } from "#src/shared/node/use-node-status.ts";
import type { PageId, RouteId } from "#src/shared/routes.ts";
import { AgentScreen } from "#src/features/agent/ui/agent-screen.tsx";
import { ApiScreen } from "#src/features/developers/ui/api-screen.tsx";
import { BuildScreen } from "#src/features/app-builder/ui/build-screen.tsx";
import { ChatScreen } from "#src/features/chat/ui/chat-screen.tsx";
import { CreditChatScreen } from "#src/features/credit/ui/credit-chat-screen.tsx";
import { CreditImagesScreen } from "#src/features/credit/ui/credit-images-screen.tsx";
import { CreditScreen } from "#src/features/credit/ui/credit-screen.tsx";
import { CreditWalletScreen } from "#src/features/credit/ui/credit-wallet-screen.tsx";
import { pendingRedeemHref } from "#src/features/gift/gift-link.ts";
import { GiftScreen } from "#src/features/gift/ui/gift-screen.tsx";
import { HelpScreen } from "#src/features/help/ui/help-screen.tsx";
import { getPageRedeemSetup } from "#src/features/redeem/use-redeem-setup.ts";
import { ImagesScreen } from "#src/features/images/ui/images-screen.tsx";
import { LandingScreen } from "#src/features/landing/ui/landing-screen.tsx";
import { RedeemScreen } from "#src/features/redeem/ui/redeem-screen.tsx";
import { WalletScreen } from "#src/features/wallet/ui/wallet-screen.tsx";
import { WorkspaceScreen } from "#src/features/workspaces/ui/workspace-screen.tsx";
import { WorkspacesScreen } from "#src/features/workspaces/ui/workspaces-screen.tsx";
import { AntTheme } from "#src/shared/ui/ant-theme.tsx";
import { useRoute } from "#src/app/use-route.ts";

type AppRouteId = Exclude<RouteId, "home">;

const SCREENS: Readonly<Record<AppRouteId, () => JSX.Element>> = {
  chat: ChatScreen,
  images: ImagesScreen,
  agent: AgentScreen,
  build: BuildScreen,
  wallet: WalletScreen,
  api: ApiScreen,
  help: HelpScreen,
  gift: GiftScreen,
  redeem: RedeemScreen,
  credit: CreditScreen,
  workspace: WorkspaceScreen,
  workspaces: WorkspacesScreen,
};

// Where the browser cannot run the node, every use is paid from credit held by the service.
const CREDIT_SCREENS: Readonly<Record<AppRouteId, () => JSX.Element>> = {
  ...SCREENS,
  chat: CreditChatScreen,
  images: CreditImagesScreen,
  wallet: CreditWalletScreen,
  redeem: CreditWalletScreen,
};

function PageBackupPrompt(): JSX.Element | null {
  const state = useBackupState(getPageNodeStore(), getNodeRuntime().subscribe);
  return <BackupPrompt state={state} />;
}

function renderPage(route: PageId, isCreditMode: boolean): JSX.Element {
  if (route === "home") return <LandingScreen />;
  if (route === "notFound") return <NotFoundScreen />;
  const Screen = (isCreditMode ? CREDIT_SCREENS : SCREENS)[route];
  return (
    <AppShell route={route}>
      <PageBackupPrompt />
      <RouteView route={route}>
        <Screen />
      </RouteView>
    </AppShell>
  );
}

export function App(): JSX.Element {
  const route = useRoute();
  const isCreditMode = "unsupported" in useNodeStatus();
  const isAppScreen = route !== "home" && route !== "notFound";
  const hasStarted = useRef(false);

  useEffect(listenForAppLinks, []);

  // A page singleton: unmounting never stops the node, a second start is a no-op.
  useEffect(() => {
    if (!isAppScreen || hasStarted.current) return;
    hasStarted.current = true;
    const runtime = getNodeRuntime();
    listenForHandover(runtime);
    // The window opened last gets the node: a tab left open does not lock out the installed app.
    runtime.subscribe(() => {
      const status = runtime.getStatus();
      if ("stopped" in status && status.stopped === "NODE_IN_OTHER_TAB") {
        takeNodeHere(PAGE_NODE_LOCK_NAME, () => pendingRedeemHref());
      }
    });
    void runtime.start();
    // Saved redemption progress goes on wherever the app reopens, not only on the redeem screen.
    void getPageRedeemSetup().resume();
    if (!isCreditMode) startPageSync();
  }, [isAppScreen, isCreditMode]);

  return (
    <I18nProvider>
      <AntTheme isLanding={route === "home"}>{renderPage(route, isCreditMode)}</AntTheme>
    </I18nProvider>
  );
}

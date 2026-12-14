import { useEffect, useRef } from "react";
import type { JSX } from "react";
import { AppShell, RouteView } from "#src/components/app-shell.tsx";
import { BackupPrompt, useBackupState } from "#src/components/backup-prompt.tsx";
import { I18nProvider } from "#src/i18n/i18n-context.tsx";
import { listenForHandover, takeNodeHere } from "#src/node/node-handover.ts";
import { getNodeRuntime, getPageNodeStore, PAGE_NODE_LOCK_NAME } from "#src/node/node-runtime.ts";
import { startPageSync } from "#src/sync/page-sync.ts";
import { useNodeStatus } from "#src/node/use-node-status.ts";
import type { RouteId } from "#src/routes.ts";
import { AgentScreen } from "#src/screens/agent-screen.tsx";
import { ApiScreen } from "#src/screens/api-screen.tsx";
import { BuildScreen } from "#src/screens/build-screen.tsx";
import { ChatScreen } from "#src/screens/chat-screen.tsx";
import { CreditChatScreen } from "#src/screens/credit-chat-screen.tsx";
import { CreditImagesScreen } from "#src/screens/credit-images-screen.tsx";
import { CreditScreen } from "#src/screens/credit-screen.tsx";
import { CreditWalletScreen } from "#src/screens/credit-wallet-screen.tsx";
import { GiftScreen } from "#src/screens/gift-screen.tsx";
import { HelpScreen } from "#src/screens/help-screen.tsx";
import { getPageRedeemSetup } from "#src/redeem/use-redeem-setup.ts";
import { ImagesScreen } from "#src/screens/images-screen.tsx";
import { LandingScreen } from "#src/screens/landing-screen.tsx";
import { RedeemScreen } from "#src/screens/redeem-screen.tsx";
import { WalletScreen } from "#src/screens/wallet-screen.tsx";
import { WorkspaceScreen } from "#src/screens/workspace-screen.tsx";
import { WorkspacesScreen } from "#src/screens/workspaces-screen.tsx";
import { AntTheme } from "#src/theme/ant-theme.tsx";
import { useRoute } from "#src/use-route.ts";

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

export function App(): JSX.Element {
  const route = useRoute();
  const isCreditMode = "unsupported" in useNodeStatus();
  const isLanding = route === "home";
  const hasStarted = useRef(false);

  // The landing page never loads the node. The runtime is a page singleton: unmounting never
  // stops the node, a second start is a no-op.
  useEffect(() => {
    if (isLanding || hasStarted.current) return;
    hasStarted.current = true;
    const runtime = getNodeRuntime();
    listenForHandover(runtime);
    // The window opened last gets the node: a tab left open does not lock out the installed app.
    runtime.subscribe(() => {
      const status = runtime.getStatus();
      if ("stopped" in status && status.stopped === "NODE_IN_OTHER_TAB") {
        takeNodeHere(PAGE_NODE_LOCK_NAME);
      }
    });
    void runtime.start();
    // Saved redemption progress goes on wherever the app reopens, not only on the redeem screen.
    void getPageRedeemSetup().resume();
    if (!isCreditMode) startPageSync();
  }, [isLanding, isCreditMode]);

  const Screen = route === "home" ? undefined : (isCreditMode ? CREDIT_SCREENS : SCREENS)[route];

  return (
    <I18nProvider>
      <AntTheme isLanding={Screen === undefined}>
        {Screen === undefined ? (
          <LandingScreen />
        ) : (
          <AppShell route={route}>
            <PageBackupPrompt />
            <RouteView route={route}>
              <Screen />
            </RouteView>
          </AppShell>
        )}
      </AntTheme>
    </I18nProvider>
  );
}

import { useEffect } from "react";
import type { JSX } from "react";
import { AppShell } from "#src/components/app-shell.tsx";
import { BackupPrompt, useBackupState } from "#src/components/backup-prompt.tsx";
import { I18nProvider } from "#src/i18n/i18n-context.tsx";
import { getNodeRuntime, getPageNodeStore } from "#src/node/node-runtime.ts";
import type { RouteId } from "#src/routes.ts";
import { ChatScreen } from "#src/screens/chat-screen.tsx";
import { GiftScreen } from "#src/screens/gift-screen.tsx";
import { HelpScreen } from "#src/screens/help-screen.tsx";
import { ImagesScreen } from "#src/screens/images-screen.tsx";
import { WalletScreen } from "#src/screens/wallet-screen.tsx";
import { useRoute } from "#src/use-route.ts";

const SCREENS: Readonly<Record<RouteId, () => JSX.Element>> = {
  chat: ChatScreen,
  images: ImagesScreen,
  wallet: WalletScreen,
  help: HelpScreen,
  gift: GiftScreen,
};

function PageBackupPrompt(): JSX.Element | null {
  const state = useBackupState(getPageNodeStore(), getNodeRuntime().subscribe);
  return <BackupPrompt state={state} />;
}

export function App(): JSX.Element {
  const route = useRoute();
  const Screen = SCREENS[route];

  // The runtime is a page singleton: unmounting never stops the node, a second start is a no-op.
  useEffect(() => {
    void getNodeRuntime().start();
  }, []);

  return (
    <I18nProvider>
      <AppShell route={route}>
        <PageBackupPrompt />
        <Screen />
      </AppShell>
    </I18nProvider>
  );
}

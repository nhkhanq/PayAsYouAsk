import type { JSX } from "react";
import { EmptyScreen } from "#src/screens/empty-screen.tsx";

export function WalletScreen(): JSX.Element {
  return <EmptyScreen titleKey="wallet.title" emptyKey="wallet.empty" />;
}

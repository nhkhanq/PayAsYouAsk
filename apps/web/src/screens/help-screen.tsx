import type { JSX } from "react";
import { EmptyScreen } from "#src/screens/empty-screen.tsx";

export function HelpScreen(): JSX.Element {
  return <EmptyScreen titleKey="help.title" emptyKey="help.empty" />;
}

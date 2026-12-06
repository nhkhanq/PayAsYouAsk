import type { JSX } from "react";
import { EmptyScreen } from "#src/screens/empty-screen.tsx";

export function ChatScreen(): JSX.Element {
  return <EmptyScreen titleKey="chat.title" emptyKey="chat.empty" />;
}

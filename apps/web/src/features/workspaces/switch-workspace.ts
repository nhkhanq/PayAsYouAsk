// Refused while a paid use is not settled, so it never lands in another workspace.
import { getPageAgent } from "#src/features/agent/page-agent.ts";
import { getPageDocumentStore } from "#src/features/agent/agent-documents.ts";
import { getPageBuilder } from "#src/features/app-builder/page-builder.ts";
import { getPageChatSession } from "#src/features/chat/use-chat-session.ts";
import { getPageImageSession } from "#src/features/images/use-image-session.ts";
import { getPageWorkspaces } from "#src/features/workspaces/page-workspaces.ts";

export type SwitchPorts = {
  readonly isBusy: () => boolean;
  readonly closeOpenItems: () => void;
  readonly open: (id: string) => void;
};

export function switchWorkspace(ports: SwitchPorts, id: string): boolean {
  if (ports.isBusy()) return false;
  ports.closeOpenItems();
  ports.open(id);
  return true;
}

export const pageSwitchPorts = (): SwitchPorts => ({
  isBusy: () =>
    getPageChatSession().getState().hasPending ||
    getPageImageSession().getState().hasPending ||
    getPageAgent().getState()?.phase === "running" ||
    getPageBuilder().getView().project?.state.phase === "running",
  closeOpenItems: () => {
    const session = getPageChatSession();
    if (session.getState().messages.length > 0) session.newChat();
    getPageDocumentStore().close();
    getPageAgent().reset();
    getPageBuilder().close();
  },
  open: (id) => {
    getPageWorkspaces().open(id);
  },
});

import { App as AntApp } from "antd";
import { useI18n } from "#src/shared/i18n/i18n-context.tsx";
import { pageSwitchPorts, switchWorkspace } from "#src/features/workspaces/switch-workspace.ts";

export function useOpenWorkspace(): (id: string) => void {
  const { t } = useI18n();
  const { message } = AntApp.useApp();
  return (id) => {
    if (!switchWorkspace(pageSwitchPorts(), id)) void message.warning(t("workspace.busy"));
  };
}

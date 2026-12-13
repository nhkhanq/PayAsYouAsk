// antd and @ant-design/x: the owner chose Ant Design for the app's layout and chat (2026-12-13).
import { XProvider } from "@ant-design/x";
import { App as AntApp, theme, type ThemeConfig } from "antd";
import { useSyncExternalStore } from "react";
import type { JSX, ReactNode } from "react";

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeToScheme(onChange: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(DARK_QUERY);
  query.addEventListener("change", onChange);
  return () => {
    query.removeEventListener("change", onChange);
  };
}

const isDarkScheme = (): boolean =>
  typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;

export function useIsDark(): boolean {
  return useSyncExternalStore(subscribeToScheme, isDarkScheme, () => true);
}

const SHARED: ThemeConfig["token"] = {
  fontFamily: '"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontFamilyCode: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
  fontSize: 15,
  borderRadius: 14,
  borderRadiusLG: 20,
  borderRadiusSM: 10,
  controlHeight: 40,
  controlHeightLG: 48,
  wireframe: false,
  motionDurationMid: "0.2s",
};

export const DARK_THEME: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...SHARED,
    colorPrimary: "#5bf1d5",
    colorInfo: "#3dbefa",
    colorSuccess: "#1bdac4",
    colorWarning: "#fbc456",
    colorError: "#fc888c",
    colorLink: "#5bf1d5",
    colorBgBase: "#080a0f",
    colorBgLayout: "#080a0f",
    colorBgContainer: "#11151f",
    colorBgElevated: "#191e2a",
    colorBorder: "#2e3442",
    colorBorderSecondary: "#1e232f",
    colorTextBase: "#f5f7fa",
    colorTextSecondary: "#acb5c3",
    colorTextTertiary: "#818b9c",
  },
  components: {
    Button: { primaryColor: "#080a0f", primaryShadow: "none", fontWeight: 600 },
    Layout: { siderBg: "#0c1017", headerBg: "#080a0f", bodyBg: "#080a0f" },
    Menu: {
      itemBg: "transparent",
      itemSelectedBg: "#0f2b29",
      itemSelectedColor: "#5bf1d5",
      itemHoverBg: "#191e2a",
    },
    Drawer: { colorBgElevated: "#0c1017" },
  },
};

export const LIGHT_THEME: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    ...SHARED,
    colorPrimary: "#098682",
    colorInfo: "#0a7fc0",
    colorSuccess: "#098682",
    colorWarning: "#b5700d",
    colorError: "#b6202a",
    colorLink: "#06696b",
    colorBgBase: "#ffffff",
    colorBgLayout: "#f8f9fc",
    colorBorder: "#d3d8e1",
    colorBorderSecondary: "#e0e4eb",
    colorTextBase: "#0c1017",
    colorTextSecondary: "#434d60",
    colorTextTertiary: "#626c7f",
  },
  components: {
    Button: { primaryShadow: "none", fontWeight: 600 },
    Layout: { siderBg: "#f1f3f7", headerBg: "#f8f9fc", bodyBg: "#f8f9fc" },
    Menu: {
      itemBg: "transparent",
      itemSelectedBg: "#d9f7f1",
      itemSelectedColor: "#06696b",
    },
    Drawer: { colorBgElevated: "#f1f3f7" },
  },
};

export function AntTheme({ children }: { readonly children: ReactNode }): JSX.Element {
  const isDark = useIsDark();
  return (
    <XProvider theme={isDark ? DARK_THEME : LIGHT_THEME}>
      <AntApp component={false}>{children}</AntApp>
    </XProvider>
  );
}

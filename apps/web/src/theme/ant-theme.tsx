import { XProvider } from "@ant-design/x";
import { App as AntApp, theme, type ThemeConfig } from "antd";
import type { JSX, ReactNode } from "react";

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
    colorPrimary: "#121212",
    colorInfo: "#0b7c75",
    colorSuccess: "#1e9e5a",
    colorWarning: "#d99a00",
    colorError: "#d92c4c",
    colorLink: "#0b7c75",
    colorLinkHover: "#0b5f59",
    colorBgBase: "#ffffff",
    colorBgLayout: "#fafaf7",
    colorBgContainer: "#ffffff",
    colorBorder: "#d9d6cc",
    colorBorderSecondary: "#eceae4",
    colorFillSecondary: "#f1f0ea",
    colorFillTertiary: "#f4f3ee",
    colorTextBase: "#121212",
    colorTextSecondary: "#4a4a4a",
    colorTextTertiary: "#6b6b6b",
    colorTextQuaternary: "#a3a19a",
    boxShadow: "0 14px 26px rgb(18 18 18 / 0.1)",
    boxShadowSecondary: "0 14px 26px rgb(18 18 18 / 0.1)",
  },
  components: {
    Button: {
      borderRadius: 999,
      borderRadiusLG: 999,
      borderRadiusSM: 999,
      fontWeight: 700,
      primaryShadow: "none",
      defaultShadow: "none",
      dangerShadow: "none",
      defaultBorderColor: "#eceae4",
      defaultHoverBorderColor: "#d9d6cc",
      defaultHoverColor: "#121212",
      defaultHoverBg: "#ffffff",
      defaultActiveBorderColor: "#121212",
      defaultActiveColor: "#121212",
      colorPrimaryHover: "#3a3a3a",
      colorPrimaryActive: "#000000",
      textHoverBg: "#f1f0ea",
    },
    Input: {
      activeBorderColor: "#121212",
      hoverBorderColor: "#a3a19a",
      activeShadow: "0 0 0 1px #121212",
    },
    InputNumber: {
      activeBorderColor: "#121212",
      hoverBorderColor: "#a3a19a",
      activeShadow: "0 0 0 1px #121212",
    },
    Select: { optionSelectedBg: "#f1f0ea", activeBorderColor: "#121212" },
    Card: { borderRadiusLG: 20 },
    Modal: { borderRadiusLG: 24 },
    Layout: { siderBg: "#ffffff", headerBg: "#fafaf7", bodyBg: "#fafaf7" },
    Menu: {
      itemBg: "transparent",
      itemSelectedBg: "#f1f0ea",
      itemSelectedColor: "#121212",
      itemHoverBg: "#f4f3ee",
    },
    Drawer: { colorBgElevated: "#ffffff" },
    Progress: { defaultColor: "#14c4b8" },
    Checkbox: { colorPrimary: "#121212" },
    Tag: { defaultBg: "#f1f0ea" },
  },
};

export function AntTheme({
  children,
  isDark = false,
}: {
  readonly children: ReactNode;
  readonly isDark?: boolean;
}): JSX.Element {
  return (
    <XProvider theme={isDark ? DARK_THEME : LIGHT_THEME}>
      <AntApp component={false}>{children}</AntApp>
    </XProvider>
  );
}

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

export const LANDING_THEME: ThemeConfig = {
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

export const APP_THEME: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    ...SHARED,
    colorPrimary: "#f4f3ee",
    colorInfo: "#5fe0d3",
    colorSuccess: "#6fe3a8",
    colorWarning: "#ffd36b",
    colorError: "#ff8a9c",
    colorLink: "#5fe0d3",
    colorLinkHover: "#9af0e6",
    colorBgBase: "#111110",
    colorBgLayout: "#111110",
    colorBgContainer: "#1a1a18",
    colorBgElevated: "#1f1f1d",
    colorBorder: "#34332f",
    colorBorderSecondary: "#262522",
    colorFillSecondary: "#262522",
    colorFillTertiary: "#1f1f1d",
    colorTextBase: "#f4f3ee",
    colorTextSecondary: "#c4c1b8",
    colorTextTertiary: "#9a978e",
    colorTextQuaternary: "#77746b",
    colorTextLightSolid: "#121212",
    boxShadow: "0 14px 26px rgb(0 0 0 / 0.45)",
    boxShadowSecondary: "0 14px 26px rgb(0 0 0 / 0.45)",
  },
  components: {
    Button: {
      borderRadius: 999,
      borderRadiusLG: 999,
      borderRadiusSM: 999,
      fontWeight: 700,
      colorPrimary: "#f4f3ee",
      primaryColor: "#121212",
      primaryShadow: "none",
      defaultShadow: "none",
      dangerShadow: "none",
      defaultBg: "transparent",
      defaultBorderColor: "#34332f",
      defaultColor: "#f4f3ee",
      defaultHoverBg: "#1f1f1d",
      defaultHoverBorderColor: "#77746b",
      defaultHoverColor: "#ffffff",
      defaultActiveBg: "#262522",
      defaultActiveBorderColor: "#f4f3ee",
      defaultActiveColor: "#ffffff",
      colorPrimaryHover: "#ffffff",
      colorPrimaryActive: "#d9d6cc",
      textHoverBg: "#1f1f1d",
      dangerColor: "#121212",
    },
    Input: {
      activeBorderColor: "#f4f3ee",
      hoverBorderColor: "#77746b",
      activeShadow: "0 0 0 1px #f4f3ee",
    },
    InputNumber: {
      activeBorderColor: "#f4f3ee",
      hoverBorderColor: "#77746b",
      activeShadow: "0 0 0 1px #f4f3ee",
    },
    Select: {
      optionSelectedBg: "#262522",
      optionSelectedColor: "#f4f3ee",
      optionActiveBg: "#2b2a27",
      controlItemBgActiveHover: "#34332f",
      activeBorderColor: "#f4f3ee",
      selectorBg: "transparent",
    },
    Dropdown: { controlItemBgHover: "#262522" },
    Card: { borderRadiusLG: 20 },
    Modal: { borderRadiusLG: 24, contentBg: "#1a1a18", headerBg: "#1a1a18" },
    Layout: { siderBg: "#0d0d0c", headerBg: "#111110", bodyBg: "#111110" },
    Menu: {
      itemBg: "transparent",
      itemSelectedBg: "#10302d",
      itemSelectedColor: "#7debe0",
      itemHoverBg: "#1f1f1d",
    },
    Drawer: { colorBgElevated: "#0d0d0c" },
    Progress: { defaultColor: "#5fe0d3" },
    Checkbox: { colorPrimary: "#5fe0d3", colorPrimaryHover: "#9af0e6", colorWhite: "#121212" },
    Tag: { defaultBg: "#262522" },
  },
};

export function AntTheme({
  children,
  isLanding = false,
}: {
  readonly children: ReactNode;
  readonly isLanding?: boolean;
}): JSX.Element {
  return (
    <XProvider theme={isLanding ? LANDING_THEME : APP_THEME}>
      <AntApp component={false}>{children}</AntApp>
    </XProvider>
  );
}

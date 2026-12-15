import { describe, expect, it } from "vitest";
import type { DashboardView } from "#src/dashboard/dashboard.ts";
import {
  escapeHtml,
  formatUsdCents,
  renderDashboardPage,
  renderLoginPage,
} from "#src/dashboard/dashboard-page.ts";

const READ_AT_MS = Date.parse("2026-12-09T11:59:00Z");

const VIEW: DashboardView = {
  asOfMs: Date.parse("2026-12-09T12:00:00Z"),
  node: { status: "fresh", readAtMs: READ_AT_MS, errorCode: undefined },
  vouchers: {
    issuedCount: 3,
    issuedValueUsdCents: 123_456n,
    redeemedCount: 1,
    redeemedValueUsdCents: 500n,
    redeemedAmountShannons: 20_000_000_000n,
    inProgressCount: 1,
    inProgressValueUsdCents: 100n,
    unredeemedCount: 1,
    unredeemedValueUsdCents: 5n,
  },
  channels: {
    userChannelsOpenCount: 2,
    userChannelsPendingCount: 1,
    userChannelsClosingCount: 0,
    takingsLockedShannons: 1_500_000_000n,
    serviceChannelsReadyCount: 2,
    serviceChannelsNotReadyCount: 0,
    serviceInFlightCount: 0,
    floatShannons: 90_000_000_000n,
    staleChannelsCount: 0,
  },
  fees: {
    todayShannons: 150_000_000n,
    weekShannons: 250_000_000n,
    totalShannons: 300_000_000n,
    sinceMs: Date.parse("2026-12-01T08:00:00Z"),
    isEstimated: true,
  },
  lowFloatThresholdShannons: 100_000_000_000n,
  isRateSimulated: true,
  isFloatLow: true,
};

describe("renderDashboardPage", () => {
  it("shows float, takings, fees and vouchers in CKB and dollars, fees labelled estimated", () => {
    const html = renderDashboardPage(VIEW);
    expect(html).toContain("900 CKB");
    expect(html).toContain("15 CKB");
    expect(html).toContain("1.5 CKB");
    expect(html).toContain("Estimated, since 2026-12-01");
    expect(html).toContain("$1,234.56");
    expect(html).toContain("Updated 2026-12-09 11:59 UTC. Testnet.");
    expect(html).toContain("200 CKB sent at a simulated rate");
    expect(renderDashboardPage({ ...VIEW, isRateSimulated: false })).not.toContain("simulated");
  });

  it("counts gift links waiting, used and expired, and leaves them out when not given", () => {
    const html = renderDashboardPage({
      ...VIEW,
      gifts: { waitingCount: 4, redeemingCount: 1, usedCount: 2, expiredCount: 3 },
    });
    expect(html).toContain("Gift links");
    expect(html).toMatch(/Waiting<\/p><p class="value">4<\/p><p class="note">1 being redeemed now/);
    expect(html).toMatch(/Used<\/p><p class="value">2</);
    expect(html).toMatch(/Expired<\/p><p class="value">3</);
    expect(renderDashboardPage(VIEW)).not.toContain("Gift links");
  });

  it("states a low float in words with a mark, not by colour alone", () => {
    const html = renderDashboardPage(VIEW);
    expect(html).toContain(
      "Float is low: 900 CKB left on channels to the service (alert at 1,000 CKB). " +
        "Open another channel to the service.",
    );
    expect(renderDashboardPage({ ...VIEW, isFloatLow: false })).not.toContain("Float is low");
    expect(renderDashboardPage({ ...VIEW, isFloatLow: undefined })).not.toContain("Float is low");
  });

  it("says a timeout is not confirmed yet and shows the time of the last good read", () => {
    const html = renderDashboardPage({
      ...VIEW,
      node: { status: "unknown", readAtMs: READ_AT_MS, errorCode: "RPC_TIMEOUT" },
      isFloatLow: undefined,
    });
    expect(html).toContain(
      escapeHtml("We can't confirm the latest numbers yet. Showing 2026-12-09 11:59 UTC."),
    );
    expect(html).not.toContain("Updated");
    expect(html).not.toMatch(/failed/i);
  });

  it("names the code when the node refused", () => {
    const html = renderDashboardPage({
      ...VIEW,
      node: { status: "failed", readAtMs: undefined, errorCode: "RPC_UNAUTHORIZED" },
      channels: undefined,
      isFloatLow: undefined,
    });
    expect(html).toContain(
      escapeHtml("Can't read the node: RPC_UNAUTHORIZED. Check FIBER_RPC_URL and the node."),
    );
    expect(html).toContain("Channel numbers appear after the first read of the node.");
  });

  it("escapes every interpolated value", () => {
    const html = renderDashboardPage({
      ...VIEW,
      node: { status: "failed", readAtMs: READ_AT_MS, errorCode: "<script>alert(1)</script>" },
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(escapeHtml(`"'&`)).toBe("&quot;&#39;&amp;");
  });

  it("carries no script and loads nothing from elsewhere", () => {
    const html = renderDashboardPage(VIEW);
    const icon = /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,[^"]+">/;
    expect(html).toMatch(icon);
    expect(html.replace(icon, "")).not.toMatch(/<script|<link|src=|https?:\/\//);
  });

  it("names the wallet that pays redemptions, when known", () => {
    const address = "ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsq";
    expect(renderDashboardPage({ ...VIEW, walletAddress: address })).toContain(
      `voucher wallet <code>${address}</code>`,
    );
    expect(renderDashboardPage(VIEW)).not.toContain("voucher wallet");
  });

  it("declares every colour once as a custom property and uses only those", () => {
    const html = renderDashboardPage(VIEW);
    const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
    const rules = style.slice(style.indexOf("}") + 1);
    expect(rules).not.toMatch(/hsl\(|#[0-9a-f]{3,6}\b|\d+px/i);
  });
});

describe("renderLoginPage", () => {
  it("asks only for the token, with the logo as its icon", () => {
    const html = renderLoginPage();
    expect(html).toContain('name="token"');
    expect(html).toContain('rel="icon"');
    expect(html).not.toContain("OPERATOR_TOKEN");
    expect(html).not.toContain("12 hours");
  });
});

describe("formatUsdCents", () => {
  it("formats bigint cents with no floating point", () => {
    expect(formatUsdCents(0n)).toBe("$0.00");
    expect(formatUsdCents(5n)).toBe("$0.05");
    expect(formatUsdCents(123_456_789_012_345_678n)).toBe("$1,234,567,890,123,456.78");
  });
});

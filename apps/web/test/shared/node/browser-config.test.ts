import { describe, expect, it } from "vitest";
import { toBrowserConfig } from "#src/shared/node/browser-config.ts";

const DEFAULT_CONFIG = [
  "fiber:",
  '  listening_addr: "/ip4/0.0.0.0/tcp/8228"',
  "  bootnode_addrs:",
  '    - "/ip4/43.199.24.44/tcp/8228/p2p/QmZ2"',
  '    - "/ip4/54.255.71.126/tcp/8228/p2p/QmcM"',
  "  announce_listening_addr: true",
  "  announced_addrs:",
  "",
].join("\n");

describe("toBrowserConfig", () => {
  it("drops the TCP bootnodes and stops announcing a listening address", () => {
    const config = toBrowserConfig(DEFAULT_CONFIG);
    expect(config).toContain("  bootnode_addrs: []\n  announce_listening_addr: false\n");
    expect(config).not.toContain("43.199.24.44");
  });

  it("refuses a config whose shape changed", () => {
    expect(() => toBrowserConfig("fiber:\n")).toThrow("expected bootnode lines");
  });
});

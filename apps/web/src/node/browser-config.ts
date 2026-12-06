// fiber-js README "Default configuration": a browser node cannot dial the TCP bootnodes.
const BOOTNODES_PATTERN = /^(\s*)bootnode_addrs:\n(?:\1\s+- .*\n)+/m;
const ANNOUNCE_PATTERN = /^(\s*)announce_listening_addr: true$/m;

// No bootnode: the node dials only the reseller the user opens a channel to.
export function toBrowserConfig(defaultConfig: string): string {
  if (!BOOTNODES_PATTERN.test(defaultConfig) || !ANNOUNCE_PATTERN.test(defaultConfig)) {
    throw new Error("the default config no longer has the expected bootnode lines");
  }
  return defaultConfig
    .replace(BOOTNODES_PATTERN, "$1bootnode_addrs: []\n")
    .replace(ANNOUNCE_PATTERN, "$1announce_listening_addr: false");
}

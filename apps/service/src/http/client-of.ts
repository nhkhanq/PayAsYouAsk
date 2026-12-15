import type { IncomingMessage } from "node:http";
import { clientKeyFromHeader, clientKeyOf, isLocalAddress } from "#src/http/client-address.ts";
import type { Logger } from "#src/logging/logger.ts";

export type ClientOf = (request: IncomingMessage, logger: Logger) => string | undefined;

// The caller's address, the key for the unpaid-challenge limit. Behind a trusted proxy, the last
// value of its header: earlier values come from the client and could be anything.
export function createClientOf(clientAddressHeader: string | undefined): ClientOf {
  let hasWarnedHeaderMissing = false;
  let hasWarnedLocalPeer = false;
  let hasWarnedHeaderNotAddress = false;
  return (request, logger) => {
    const name = clientAddressHeader;
    const raw = name === undefined ? undefined : request.headers[name];
    const header = Array.isArray(raw) ? raw.at(-1) : raw;
    const forwarded = header?.split(",").at(-1)?.trim();
    if (forwarded !== undefined && forwarded !== "") {
      const { key, isAddress } = clientKeyFromHeader(forwarded);
      // Still counted under the value given; every caller with that value shares one limit.
      if (!isAddress && !hasWarnedHeaderNotAddress) {
        hasWarnedHeaderNotAddress = true;
        logger.warn(
          "client address header holds no IP address; callers sharing its value share one limit",
          {
            header: name,
          },
        );
      }
      return key;
    }
    // Configured but absent: the proxy did not set it, so every such caller shares its address.
    if (name !== undefined && !hasWarnedHeaderMissing) {
      hasWarnedHeaderMissing = true;
      logger.warn("client address header missing; using the connection's address", {
        header: name,
      });
    }
    const address = request.socket.remoteAddress;
    if (address === undefined) return undefined;
    // No header set and the peer is local: most likely a proxy, so every caller shares one limit.
    if (name === undefined && !hasWarnedLocalPeer && isLocalAddress(address)) {
      hasWarnedLocalPeer = true;
      logger.warn(
        "requests come from a local address and CLIENT_ADDRESS_HEADER is not set; " +
          "behind a proxy every caller shares one unpaid-challenge limit",
      );
    }
    return clientKeyOf(address);
  };
}

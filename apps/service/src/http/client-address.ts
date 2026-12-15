import { isIPv4, isIPv6 } from "node:net";

const MAX_KEY_CHARS = 64;
const IPV6_GROUPS = 8;
// One IPv6 host is usually given a whole /64, so a limit per address would be one per request.
const IPV6_PREFIX_GROUPS = 4;

/** A counting key, never shown or stored: IPv4 as is, IPv6 by its /64. */
export function clientKeyOf(address: string): string {
  let value = address.trim();
  // "[2001:db8::1]:443" from some proxies, or a zone id as in "fe80::1%eth0".
  if (value.startsWith("[") && value.includes("]")) value = value.slice(1, value.indexOf("]"));
  const zone = value.indexOf("%");
  if (zone >= 0) value = value.slice(0, zone);
  // "203.0.113.5:41234" from proxies that append the port: a new port must not make a new client.
  const withPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value)?.[1];
  if (withPort !== undefined) value = withPort;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(value)?.[1];
  if (mapped !== undefined && isIPv4(mapped)) return mapped;
  if (isIPv4(value)) return value;
  if (isIPv6(value)) {
    return `${expandIPv6(value).slice(0, IPV6_PREFIX_GROUPS).join(":")}::/64`;
  }
  return value.slice(0, MAX_KEY_CHARS);
}

export type HeaderClient = {
  readonly key: string;
  /** False when the value named no IP address (`for=unknown`, an obfuscated name, a host name). */
  readonly isAddress: boolean;
};

/** Reads `for=` of an RFC 7239 `Forwarded` element, or the whole element (`X-Forwarded-For`). */
export function clientKeyFromHeader(element: string): HeaderClient {
  let value = element.trim();
  const forParam = value
    .split(";")
    .map((part) => part.trim())
    .find((part) => /^for=/i.test(part));
  if (forParam !== undefined) value = forParam.slice("for=".length).trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  const key = clientKeyOf(value);
  return { key, isAddress: isIPv4(key) || key.endsWith("::/64") };
}

/** A local caller is most likely a proxy, worth a warning when no client header is set. */
export function isLocalAddress(address: string): boolean {
  const key = clientKeyOf(address);
  if (isIPv4(key)) {
    const [a = 0, b = 0] = key.split(".").map(Number);
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254)
    );
  }
  const first = Number.parseInt(key.split(":")[0] ?? "", 16);
  // ::1 keys as 0:0:0:0::/64; fc00::/7 unique local; fe80::/10 link-local.
  return key === "0:0:0:0::/64" || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

function expandIPv6(address: string): string[] {
  let text = address.toLowerCase();
  // A dotted IPv4 tail ("::ffff:1.2.3.4", "64:ff9b::1.2.3.4") is two groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail !== null) {
    const [a, b, c, d] = tail.slice(1).map(Number) as [number, number, number, number];
    const groups = `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
    text = text.slice(0, tail.index) + groups;
  }
  const [head = "", rest] = text.split("::");
  const left = head === "" ? [] : head.split(":");
  const right = rest === undefined || rest === "" ? [] : rest.split(":");
  const zeros =
    rest === undefined ? [] : Array<string>(IPV6_GROUPS - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => Number.parseInt(group, 16).toString(16));
}

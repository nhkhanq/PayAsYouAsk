import { describe, expect, it } from "vitest";
import { clientKeyFromHeader, clientKeyOf, isLocalAddress } from "#src/http/client-address.ts";

describe("clientKeyOf", () => {
  it("keeps an IPv4 address, and unwraps an IPv4-mapped IPv6 one", () => {
    expect(clientKeyOf("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKeyOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(clientKeyOf("::FFFF:203.0.113.7")).toBe("203.0.113.7");
  });

  it("groups IPv6 addresses by their /64, however they are written", () => {
    const key = "2001:db8:aa:1::/64";
    expect(clientKeyOf("2001:db8:aa:1::1")).toBe(key);
    expect(clientKeyOf("2001:0db8:00aa:0001:ffff:1:2:3")).toBe(key);
    expect(clientKeyOf("[2001:db8:aa:1::9]:443")).toBe(key);
    expect(clientKeyOf("2001:DB8:AA:1:0:0:0:5")).toBe(key);
    expect(clientKeyOf("2001:db8:aa:2::1")).not.toBe(key);
  });

  it("handles the short and embedded forms", () => {
    expect(clientKeyOf("::1")).toBe("0:0:0:0::/64");
    expect(clientKeyOf("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(clientKeyOf("64:ff9b::198.51.100.1")).toBe("64:ff9b:0:0::/64");
  });

  it("drops the port a proxy appended to an IPv4 address", () => {
    expect(clientKeyOf("203.0.113.5:41234")).toBe("203.0.113.5");
    expect(clientKeyOf("203.0.113.5:1")).toBe(clientKeyOf("203.0.113.5:65535"));
  });

  it("uses anything else as given, cut to 64 characters", () => {
    expect(clientKeyOf(" unknown ")).toBe("unknown");
    expect(clientKeyOf("x".repeat(100))).toHaveLength(64);
  });
});

describe("clientKeyFromHeader", () => {
  it("takes the for= of a Forwarded element, quoted or not, with or without a port", () => {
    const v6 = { key: "2001:db8:aa:1::/64", isAddress: true };
    expect(clientKeyFromHeader('for="[2001:db8:aa:1::1]:4711"')).toEqual(v6);
    expect(clientKeyFromHeader('proto=https; For="[2001:db8:aa:1::9]"; by=x')).toEqual(v6);
    expect(clientKeyFromHeader("for=192.0.2.60:51000;proto=http")).toEqual({
      key: "192.0.2.60",
      isAddress: true,
    });
    expect(clientKeyFromHeader("for=192.0.2.60")).toEqual({ key: "192.0.2.60", isAddress: true });
  });

  it("keys a plain header value as clientKeyOf does", () => {
    expect(clientKeyFromHeader(" 203.0.113.5 ")).toEqual({ key: "203.0.113.5", isAddress: true });
    expect(clientKeyFromHeader("[2001:db8::1]:443")).toEqual({
      key: "2001:db8:0:0::/64",
      isAddress: true,
    });
  });

  it("says when the value names no IP address", () => {
    expect(clientKeyFromHeader("for=unknown")).toEqual({ key: "unknown", isAddress: false });
    expect(clientKeyFromHeader('for="_hidden"')).toEqual({ key: "_hidden", isAddress: false });
    expect(clientKeyFromHeader("proxy.example").isAddress).toBe(false);
  });
});

describe("isLocalAddress", () => {
  it("is true for loopback and private addresses", () => {
    for (const address of [
      "127.0.0.1",
      "::1",
      "::ffff:127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.1",
      "192.168.1.1",
      "100.64.0.1",
      "100.127.255.1",
      "169.254.1.1",
      "fd12:3456::1",
      "fe80::1%eth0",
    ]) {
      expect(isLocalAddress(address)).toBe(true);
    }
  });

  it("is false for public addresses", () => {
    for (const address of ["203.0.113.5", "172.32.0.1", "100.128.0.1", "8.8.8.8", "2001:db8::1"]) {
      expect(isLocalAddress(address)).toBe(false);
    }
  });
});

import { describe, expect, it } from "vitest";
import { clientKeyOf } from "#src/client-address.ts";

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

  it("uses anything else as given, cut to 64 characters", () => {
    expect(clientKeyOf(" unknown ")).toBe("unknown");
    expect(clientKeyOf("x".repeat(100))).toHaveLength(64);
  });
});

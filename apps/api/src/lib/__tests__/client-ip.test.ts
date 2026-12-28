import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import {
  extractClientIp,
  isPrivateOrReservedIp,
  normalizeIpCandidate,
  resolveClientIpFromHeaders,
} from "../client-ip.ts";

function fromRecord(headers: Record<string, string>): string | null {
  const lower = new Map<string, string>();
  for (const [key, value] of Object.entries(headers)) {
    lower.set(key.toLowerCase(), value);
  }
  return resolveClientIpFromHeaders((name) => lower.get(name.toLowerCase()));
}

describe("normalizeIpCandidate", () => {
  it("normalizes IPv4, IPv4:port, IPv6, bracketed IPv6:port, and IPv4-mapped IPv6", () => {
    expect(normalizeIpCandidate("203.0.113.5")).toBe("203.0.113.5");
    expect(normalizeIpCandidate(" 203.0.113.5:54321 ")).toBe("203.0.113.5");
    expect(normalizeIpCandidate("::ffff:203.0.113.5")).toBe("203.0.113.5");
    expect(normalizeIpCandidate('"[2001:db8::1]:443"')).toBe("2001:db8::1");
    expect(normalizeIpCandidate("[2001:DB8::1]")).toBe("2001:db8::1");
    expect(normalizeIpCandidate("fe80::1%eth0")).toBe("fe80::1");
  });

  it("rejects empty, unknown, and invalid values", () => {
    expect(normalizeIpCandidate("")).toBeNull();
    expect(normalizeIpCandidate("unknown")).toBeNull();
    expect(normalizeIpCandidate('"unknown"')).toBeNull();
    expect(normalizeIpCandidate("999.999.999.999")).toBeNull();
    expect(normalizeIpCandidate("not-an-ip")).toBeNull();
  });
});

describe("isPrivateOrReservedIp", () => {
  it("identifies RFC1918, loopback, Docker bridge, and CGNAT/tunnel ranges", () => {
    expect(isPrivateOrReservedIp("10.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("172.18.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("192.168.1.25")).toBe(true);
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("100.89.128.1")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("fd00::1")).toBe(true);
    expect(isPrivateOrReservedIp("fe80::1")).toBe(true);
  });

  it("treats public IPv4 and IPv6 addresses as non-private", () => {
    expect(isPrivateOrReservedIp("203.0.113.50")).toBe(false);
    expect(isPrivateOrReservedIp("198.51.100.10")).toBe(false);
    expect(isPrivateOrReservedIp("172.32.0.1")).toBe(false);
    expect(isPrivateOrReservedIp("100.63.255.255")).toBe(false);
    expect(isPrivateOrReservedIp("2001:db8::1")).toBe(false);
  });
});

describe("resolveClientIpFromHeaders", () => {
  it("prefers CF-Connecting-IP and True-Client-IP over VPS/Docker proxy headers", () => {
    expect(
      fromRecord({
        "cf-connecting-ip": "203.0.113.50",
        "x-forwarded-for": "198.51.100.10, 172.18.0.1",
        "x-real-ip": "198.51.100.10",
      }),
    ).toBe("203.0.113.50");

    expect(
      fromRecord({
        "true-client-ip": "203.0.113.51",
        "x-forwarded-for": "198.51.100.10",
      }),
    ).toBe("203.0.113.51");
  });

  it("picks the real client IP from X-Forwarded-For when VPS and Docker IPs follow", () => {
    expect(
      fromRecord({
        "x-forwarded-for": "203.0.113.50, 198.51.100.10, 172.18.0.1",
        "x-real-ip": "198.51.100.10",
      }),
    ).toBe("203.0.113.50");
  });

  it("skips leading private/CGNAT/tunnel IPs in X-Forwarded-For to find the public client IP", () => {
    expect(
      fromRecord({
        "x-forwarded-for": "100.89.128.1, 203.0.113.50, 172.18.0.1",
      }),
    ).toBe("203.0.113.50");
  });

  it("prefers public X-Real-IP when local Nginx only appended the VPS IP to X-Forwarded-For", () => {
    expect(
      fromRecord({
        "x-real-ip": "203.0.113.50",
        "x-forwarded-for": "198.51.100.10",
      }),
    ).toBe("203.0.113.50");
  });

  it("uses public X-Real-IP when X-Forwarded-For only contains Docker/private IPs", () => {
    expect(
      fromRecord({
        "x-real-ip": "203.0.113.50",
        "x-forwarded-for": "172.18.0.1",
      }),
    ).toBe("203.0.113.50");
  });

  it("supports RFC 7239 Forwarded header and X-Client-IP", () => {
    expect(
      fromRecord({
        forwarded: 'for=172.18.0.1, for="[2001:db8::42]:443";proto=https',
      }),
    ).toBe("2001:db8::42");

    expect(
      fromRecord({
        "x-client-ip": "::ffff:203.0.113.99",
      }),
    ).toBe("203.0.113.99");
  });

  it("falls back to the first private LAN IP in homelab deployments", () => {
    expect(
      fromRecord({
        "x-forwarded-for": "192.168.1.25, 172.18.0.1",
        "x-real-ip": "172.18.0.1",
      }),
    ).toBe("192.168.1.25");
  });

  it("returns null when no IP headers are present", () => {
    expect(fromRecord({})).toBeNull();
  });

  it("works end-to-end with a Hono Context", async () => {
    const app = new Hono();
    app.get("/ip", (c) => c.json({ ip: extractClientIp(c) }));

    const res = await app.request("/ip", {
      headers: {
        "x-forwarded-for": "100.89.128.1, 203.0.113.77",
        "x-real-ip": "172.18.0.1",
      },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ip: "203.0.113.77" });
  });
});

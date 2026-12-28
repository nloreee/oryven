import type { Context } from "hono";

const MAX_IP_LENGTH = 64;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV4_WITH_PORT_PATTERN = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}):\d+$/;
const BRACKETED_IPV6_PATTERN = /^\[([^\]]+)\](?::\d+)?$/;
const IPV6_ALLOWED_CHARS = /^[0-9a-fA-F:.]+$/;

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const match = IPV4_PATTERN.exec(ip);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return null;
  return [a, b, c, d];
}

/**
 * Normalizes a raw IP candidate from proxy headers:
 * - trims whitespace and optional surrounding quotes
 * - strips IPv6 brackets and optional `:port`
 * - strips IPv4 `:port`
 * - unwraps IPv4-mapped IPv6 addresses (`::ffff:203.0.113.5` -> `203.0.113.5`)
 * - rejects empty strings, `"unknown"`, and malformed values
 */
export function normalizeIpCandidate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = value.slice(1, -1).trim();
  }
  if (!value || value.toLowerCase() === "unknown") return null;

  const bracketed = BRACKETED_IPV6_PATTERN.exec(value);
  if (bracketed?.[1]) {
    value = bracketed[1].trim();
  } else {
    const ipv4Port = IPV4_WITH_PORT_PATTERN.exec(value);
    if (ipv4Port?.[1]) {
      value = ipv4Port[1];
    }
  }

  if (value.toLowerCase().startsWith("::ffff:")) {
    const mapped = value.slice(7);
    if (parseIpv4Octets(mapped)) {
      value = mapped;
    }
  }

  // Strip optional IPv6 zone index (e.g. fe80::1%eth0)
  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) {
    value = value.slice(0, zoneIndex);
  }

  if (parseIpv4Octets(value)) {
    return value.slice(0, MAX_IP_LENGTH);
  }

  if (value.includes(":") && IPV6_ALLOWED_CHARS.test(value)) {
    return value.toLowerCase().slice(0, MAX_IP_LENGTH);
  }

  return null;
}

/**
 * Returns true if the IP belongs to a private, loopback, link-local,
 * Docker bridge, or CGNAT/tunnel (e.g. 100.64.0.0/10) range.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (octets) {
    const [a, b] = octets;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT / WireGuard / Tailscale)
    if (a === 127) return true; // 127.0.0.0/8 (loopback)
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (Docker bridges / RFC 1918)
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
    return false;
  }

  const lower = ip.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 (ULA)
  if (
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true; // fe80::/10 (link-local)
  }
  return false;
}

function parseForwardedForList(headerValue: string | undefined): string[] {
  if (!headerValue) return [];
  const ips: string[] = [];
  for (const part of headerValue.split(",")) {
    const normalized = normalizeIpCandidate(part);
    if (normalized) ips.push(normalized);
  }
  return ips;
}

function parseRfc7239Forwarded(headerValue: string | undefined): string[] {
  if (!headerValue) return [];
  const ips: string[] = [];
  for (const entry of headerValue.split(",")) {
    for (const directive of entry.split(";")) {
      const trimmed = directive.trim();
      if (trimmed.toLowerCase().startsWith("for=")) {
        const normalized = normalizeIpCandidate(trimmed.slice(4));
        if (normalized) ips.push(normalized);
      }
    }
  }
  return ips;
}

/**
 * Resolves the real executing client IP from HTTP proxy headers.
 *
 * Precedence:
 * 1. `CF-Connecting-IP` / `True-Client-IP` (authoritative CDN edge headers)
 * 2. `X-Real-IP` when `X-Forwarded-For` has only a single hop that differs (e.g.
 *    upstream proxy forwarded `X-Real-IP` without `X-Forwarded-For`, so local
 *    Nginx appended the proxy/VPS IP to `X-Forwarded-For`)
 * 3. First public (non-private/CGNAT/Docker) IP in `X-Forwarded-For`
 * 4. Public `X-Real-IP`
 * 5. First public IP in RFC 7239 `Forwarded` (`for=...`)
 * 6. Public `X-Client-IP`
 * 7. Fallback to the first valid private/LAN IP (homelab / direct LAN deployments)
 */
export function resolveClientIpFromHeaders(
  getHeader: (name: string) => string | undefined,
): string | null {
  const cfIp = normalizeIpCandidate(getHeader("cf-connecting-ip"));
  if (cfIp) return cfIp;

  const trueClientIp = normalizeIpCandidate(getHeader("true-client-ip"));
  if (trueClientIp) return trueClientIp;

  const xffList = parseForwardedForList(getHeader("x-forwarded-for"));
  const realIp = normalizeIpCandidate(getHeader("x-real-ip"));
  const rfcForwardedList = parseRfc7239Forwarded(getHeader("forwarded"));
  const clientIp = normalizeIpCandidate(getHeader("x-client-ip"));

  if (xffList.length === 1 && realIp && !isPrivateOrReservedIp(realIp) && realIp !== xffList[0]) {
    return realIp;
  }

  const xffFirstPublic = xffList.find((ip) => !isPrivateOrReservedIp(ip));
  if (xffFirstPublic) return xffFirstPublic;

  if (realIp && !isPrivateOrReservedIp(realIp)) return realIp;

  const rfcFirstPublic = rfcForwardedList.find((ip) => !isPrivateOrReservedIp(ip));
  if (rfcFirstPublic) return rfcFirstPublic;

  if (clientIp && !isPrivateOrReservedIp(clientIp)) return clientIp;

  return xffList[0] ?? realIp ?? rfcForwardedList[0] ?? clientIp ?? null;
}

/**
 * Extracts the real client IP from a Hono request context.
 */
export function extractClientIp(c: Context): string | null {
  return resolveClientIpFromHeaders((name) => c.req.header(name));
}

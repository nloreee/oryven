import { createHash } from "node:crypto";
import type { ApiErrorResponse } from "@oryven/shared";
import type { MiddlewareHandler } from "hono";

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

interface VerifiedIdentityCacheEntry {
  identity: string;
  expiresAt: number;
}

export interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
  /**
   * Optional higher-capacity limit for verified authenticated read requests (`GET` / `HEAD`).
   * Keeps normal browsing bursts smooth while preserving strict limits on mutations
   * and unauthenticated traffic.
   */
  readMaxRequests?: number;
  /**
   * Optional higher-capacity limit for verified authenticated bulk import requests
   * (`X-Oryven-Import: 1` accompanied by a verified Bearer token or session cookie).
   */
  importMaxRequests?: number;
  /**
   * Bucket keying strategy:
   * - `"identity"` (default): keys verified authenticated traffic by its resolved identity
   *   so users behind the same reverse proxy/NAT do not share a single IP bucket;
   *   always falls back to client IP for unauthenticated or unverified requests.
   * - `"ip"`: always keys by client IP (recommended for auth/login brute-force limiters).
   */
  keyBy?: "identity" | "ip";
  /**
   * Session cookie name to inspect when extracting a candidate credential.
   * Defaults to `"oryven_session"`.
   */
  sessionCookieName?: string;
  /**
   * Verifies a candidate raw session token or Bearer token and returns a stable identity key
   * (e.g., `user:<id>`), or `null` if invalid. Required to grant identity-scoped buckets and
   * elevated authenticated read/import limits; unverified credentials always fall back to IP.
   */
  verifyCredential?: (rawToken: string) => Promise<string | null> | string | null;
  /**
   * TTL in milliseconds for caching verified credential hashes in memory (default: 15_000).
   */
  verifiedCacheTtlMs?: number;
}

function extractCookieValue(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) {
      const val = trimmed.slice(name.length + 1).trim();
      return val.length > 0 ? val : null;
    }
  }
  return null;
}

function extractCandidateToken(
  authHeader: string | undefined,
  cookieHeader: string | undefined,
  cookieName: string,
): string | null {
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer.length > 0) {
      return bearer;
    }
  }
  return extractCookieValue(cookieHeader, cookieName);
}

function hashCredential(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

/**
 * In-memory fixed-window rate limiter with differentiated read/mutation/import buckets
 * and verified session/token-aware keying for reverse-proxy / NAT environments.
 * Always bypasses `/health` and `/ready` probes.
 */
export function createRateLimitMiddleware(options: RateLimitOptions): MiddlewareHandler {
  const buckets = new Map<string, RateLimitBucket>();
  const verifiedCache = new Map<string, VerifiedIdentityCacheEntry>();
  const keyBy = options.keyBy ?? "identity";
  const cookieName = options.sessionCookieName ?? "oryven_session";
  const verifiedCacheTtlMs = Math.max(0, options.verifiedCacheTtlMs ?? 15_000);

  return async (c, next) => {
    if (c.req.path === "/health" || c.req.path === "/ready") {
      await next();
      return;
    }

    const now = Date.now();
    if (buckets.size > 10_000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) {
          buckets.delete(key);
        }
      }
    }
    if (verifiedCache.size > 10_000) {
      for (const [key, entry] of verifiedCache) {
        if (entry.expiresAt <= now) {
          verifiedCache.delete(key);
        }
      }
    }

    const ipKey =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      c.req.header("x-real-ip") ||
      "local";

    const rawToken = extractCandidateToken(
      c.req.header("authorization"),
      c.req.header("cookie"),
      cookieName,
    );

    let verifiedIdentity: string | null = null;
    if (rawToken && options.verifyCredential) {
      const tokenHash = hashCredential(rawToken);
      const cached = verifiedCache.get(tokenHash);
      if (cached && cached.expiresAt > now) {
        verifiedIdentity = cached.identity;
      } else {
        if (cached) {
          verifiedCache.delete(tokenHash);
        }
        // Prevent unauthenticated DB flooding: if this IP already exhausted its default IP bucket,
        // skip credential verification and enforce the IP limit directly.
        const ipDefaultBucket = buckets.get(`default:ip:${ipKey}`);
        const ipDefaultExhausted =
          ipDefaultBucket !== undefined &&
          ipDefaultBucket.resetAt > now &&
          ipDefaultBucket.count >= options.maxRequests;

        if (!ipDefaultExhausted) {
          try {
            const resolved = await options.verifyCredential(rawToken);
            if (resolved) {
              verifiedIdentity = resolved;
              if (verifiedCacheTtlMs > 0) {
                verifiedCache.set(tokenHash, {
                  identity: resolved,
                  expiresAt: now + verifiedCacheTtlMs,
                });
              }
            }
          } catch {
            // Fall back to IP bucket on verification error
          }
        }
      }
    }

    const isVerifiedAuth = verifiedIdentity !== null;
    const baseClientKey =
      keyBy === "identity" && verifiedIdentity ? `auth:${verifiedIdentity}` : `ip:${ipKey}`;

    const method = c.req.method.toUpperCase();
    const isReadMethod = method === "GET" || method === "HEAD";
    const isAuthenticatedImport =
      options.importMaxRequests !== undefined &&
      isVerifiedAuth &&
      c.req.header("x-oryven-import") === "1";
    const isAuthenticatedRead =
      !isAuthenticatedImport &&
      options.readMaxRequests !== undefined &&
      isVerifiedAuth &&
      isReadMethod;

    let effectiveLimit = options.maxRequests;
    let bucketPrefix = "default";
    if (isAuthenticatedImport) {
      effectiveLimit = options.importMaxRequests as number;
      bucketPrefix = "import";
    } else if (isAuthenticatedRead) {
      effectiveLimit = options.readMaxRequests as number;
      bucketPrefix = "read";
    }

    const clientKey = `${bucketPrefix}:${baseClientKey}`;

    const existing = buckets.get(clientKey);
    const bucket: RateLimitBucket =
      !existing || existing.resetAt <= now
        ? { count: 0, resetAt: now + options.windowMs }
        : existing;

    bucket.count += 1;
    buckets.set(clientKey, bucket);

    const remaining = Math.max(0, effectiveLimit - bucket.count);
    c.header("X-RateLimit-Limit", String(effectiveLimit));
    c.header("X-RateLimit-Remaining", String(remaining));
    c.header("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > effectiveLimit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      c.header("Retry-After", String(retryAfterSeconds));
      const requestId = c.get("requestId") as string | undefined;
      const body: ApiErrorResponse = {
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please slow down and try again shortly.",
          requestId,
        },
      };
      return c.json(body, 429);
    }

    await next();
  };
}

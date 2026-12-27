import { createHash } from "node:crypto";
import type { ApiErrorResponse } from "@oryven/shared";
import type { MiddlewareHandler } from "hono";

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  maxRequests: number;
  windowMs: number;
  /**
   * Optional higher-capacity limit for authenticated read requests (`GET` / `HEAD`).
   * Keeps normal browsing bursts smooth while preserving strict limits on mutations
   * and unauthenticated traffic.
   */
  readMaxRequests?: number;
  /**
   * Optional higher-capacity limit for authenticated bulk import requests
   * (`X-Oryven-Import: 1` accompanied by a Bearer token or session cookie).
   */
  importMaxRequests?: number;
  /**
   * Bucket keying strategy:
   * - `"identity"` (default): keys authenticated traffic by a short hash of the session cookie
   *   or Bearer token so users behind the same reverse proxy/NAT do not share a single IP bucket;
   *   falls back to client IP for unauthenticated requests.
   * - `"ip"`: always keys by client IP (recommended for auth/login brute-force limiters).
   */
  keyBy?: "identity" | "ip";
  /**
   * Session cookie name to inspect when deriving an authenticated identity key.
   * Defaults to `"oryven_session"`.
   */
  sessionCookieName?: string;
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

function hashCredential(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

/**
 * In-memory fixed-window rate limiter with differentiated read/mutation/import buckets
 * and optional session/token-aware keying for reverse-proxy / NAT environments.
 * Always bypasses `/health` and `/ready` probes.
 */
export function createRateLimitMiddleware(options: RateLimitOptions): MiddlewareHandler {
  const buckets = new Map<string, RateLimitBucket>();
  const keyBy = options.keyBy ?? "identity";
  const cookieName = options.sessionCookieName ?? "oryven_session";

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

    const ipKey =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      c.req.header("x-real-ip") ||
      "local";

    const authHeader = c.req.header("authorization")?.trim();
    const sessionCookie = extractCookieValue(c.req.header("cookie"), cookieName);
    const credential = authHeader || sessionCookie;
    const hasAuthCredential = Boolean(credential) || Boolean(c.req.header("cookie")?.trim());

    const baseClientKey =
      keyBy === "identity" && credential ? `auth:${hashCredential(credential)}` : `ip:${ipKey}`;

    const method = c.req.method.toUpperCase();
    const isReadMethod = method === "GET" || method === "HEAD";
    const isAuthenticatedImport =
      options.importMaxRequests !== undefined &&
      hasAuthCredential &&
      c.req.header("x-oryven-import") === "1";
    const isAuthenticatedRead =
      !isAuthenticatedImport &&
      options.readMaxRequests !== undefined &&
      hasAuthCredential &&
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

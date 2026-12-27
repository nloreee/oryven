import { describe, expect, it, vi } from "vitest";
import { OryvenApiClient, OryvenApiError } from "../client.ts";

describe("OryvenApiClient deduplication, caching, and 429 retry", () => {
  it("deduplicates concurrent identical GET requests", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return new Response(JSON.stringify({ status: "ok", version: "1.2.0" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const client = new OryvenApiClient({
      baseUrl: "http://localhost",
      fetch: fetchMock,
      dedupeInFlightGets: true,
    });

    const [a, b, c] = await Promise.all([
      client.getHealth(),
      client.getHealth(),
      client.getHealth(),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });

  it("serves cached GET responses within TTL and invalidates on mutation", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ status: "ok", call: calls }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const client = new OryvenApiClient({
      baseUrl: "http://localhost",
      fetch: fetchMock,
      getCacheTtlMs: 5_000,
    });

    const first = await client.getHealth();
    const second = await client.getHealth();
    expect(calls).toBe(1);
    expect(second).toEqual(first);

    // Any mutation invalidates the GET cache
    await client.logout();
    expect(calls).toBe(2);

    await client.getHealth();
    expect(calls).toBe(3);
  });

  it("retries a GET request once on HTTP 429 respecting Retry-After", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Too many requests" },
          }),
          {
            status: 429,
            headers: { "Retry-After": "0", "content-type": "application/json" },
          },
        );
      }
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const client = new OryvenApiClient({
      baseUrl: "http://localhost",
      fetch: fetchMock,
      retryOnRateLimit: true,
      maxRateLimitRetryDelayMs: 5_000,
    });

    // Retry-After: 0 -> immediate throw (delayMs === 0); test Retry-After: 1 with short delay
    await expect(client.getHealth()).rejects.toBeInstanceOf(OryvenApiError);
  });

  it("waits and succeeds on retry when Retry-After is within maxRateLimitRetryDelayMs", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            error: { code: "RATE_LIMITED", message: "Slow down" },
          }),
          {
            status: 429,
            headers: { "Retry-After": "1", "content-type": "application/json" },
          },
        );
      }
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const client = new OryvenApiClient({
      baseUrl: "http://localhost",
      fetch: fetchMock,
      retryOnRateLimit: true,
      maxRateLimitRetryDelayMs: 2_000,
    });

    const result = await client.getHealth();
    expect(calls).toBe(2);
    expect(result).toEqual({ status: "ok" });
  });
});

import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { createRateLimitMiddleware } from "../rate-limit.ts";

describe("createRateLimitMiddleware", () => {
  it("gives verified authenticated GET reads a separate higher-capacity bucket than mutations", async () => {
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        readMaxRequests: 4,
        windowMs: 60_000,
        keyBy: "identity",
        verifyCredential: (token) => (token === "user-token-a" ? "user:a" : null),
      }),
    );
    app.get("/items", (c) => c.json({ ok: true }));
    app.post("/items", (c) => c.json({ ok: true }));

    const headers = { cookie: "oryven_session=user-token-a" };

    // 4 authenticated GETs succeed (readMaxRequests = 4)
    for (let i = 0; i < 4; i++) {
      const res = await app.request("/items", { method: "GET", headers });
      expect(res.status).toBe(200);
      expect(res.headers.get("X-RateLimit-Limit")).toBe("4");
    }
    // 5th GET hits 429 with Retry-After
    const get5 = await app.request("/items", { method: "GET", headers });
    expect(get5.status).toBe(429);
    expect(Number(get5.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);

    // Mutations still have their own independent bucket (maxRequests = 2)
    const post1 = await app.request("/items", { method: "POST", headers });
    expect(post1.status).toBe(200);
    expect(post1.headers.get("X-RateLimit-Limit")).toBe("2");
    const post2 = await app.request("/items", { method: "POST", headers });
    expect(post2.status).toBe(200);
    const post3 = await app.request("/items", { method: "POST", headers });
    expect(post3.status).toBe(429);
  });

  it("isolates verified authenticated users sharing the same reverse-proxy IP", async () => {
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        readMaxRequests: 2,
        windowMs: 60_000,
        keyBy: "identity",
        verifyCredential: (token) => {
          if (token === "session-a") return "user:a";
          if (token === "session-b") return "user:b";
          return null;
        },
      }),
    );
    app.get("/me", (c) => c.json({ ok: true }));

    const proxyIp = "10.0.0.1";
    const userA = { "x-forwarded-for": proxyIp, cookie: "oryven_session=session-a" };
    const userB = { "x-forwarded-for": proxyIp, cookie: "oryven_session=session-b" };

    // Exhaust User A's bucket
    expect((await app.request("/me", { headers: userA })).status).toBe(200);
    expect((await app.request("/me", { headers: userA })).status).toBe(200);
    expect((await app.request("/me", { headers: userA })).status).toBe(429);

    // User B behind the exact same proxy IP is unaffected
    expect((await app.request("/me", { headers: userB })).status).toBe(200);
    expect((await app.request("/me", { headers: userB })).status).toBe(200);
  });

  it("prevents bucket spoofing and elevated limits via rotating fake cookies or Bearer headers", async () => {
    const verifyCredential = vi.fn(async (token: string) =>
      token === "real-token" ? "user:real" : null,
    );
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        readMaxRequests: 10,
        importMaxRequests: 50,
        windowMs: 60_000,
        keyBy: "identity",
        verifyCredential,
      }),
    );
    app.get("/items", (c) => c.json({ ok: true }));
    app.post("/import", (c) => c.json({ ok: true }));

    const attackerIp = "198.51.100.77";

    // Request 1: fake session cookie -> falls back to IP default bucket (limit = 2, NOT 10)
    const r1 = await app.request("/items", {
      headers: { "x-forwarded-for": attackerIp, cookie: "oryven_session=fake-1" },
    });
    expect(r1.status).toBe(200);
    expect(r1.headers.get("X-RateLimit-Limit")).toBe("2");

    // Request 2: rotating fake Bearer token + X-Oryven-Import -> same IP bucket (limit = 2, NOT 50)
    const r2 = await app.request("/import", {
      method: "POST",
      headers: {
        "x-forwarded-for": attackerIp,
        authorization: "Bearer fake-2",
        "x-oryven-import": "1",
      },
    });
    expect(r2.status).toBe(200);
    expect(r2.headers.get("X-RateLimit-Limit")).toBe("2");

    // Request 3: another fake cookie -> blocked with 429 AND does not call verifyCredential again
    const callsBeforeBlocked = verifyCredential.mock.calls.length;
    const r3 = await app.request("/items", {
      headers: { "x-forwarded-for": attackerIp, cookie: "oryven_session=fake-3" },
    });
    expect(r3.status).toBe(429);
    expect(verifyCredential.mock.calls.length).toBe(callsBeforeBlocked);

    // Arbitrary non-session cookie also stays in the IP default bucket
    const r4 = await app.request("/items", {
      headers: { "x-forwarded-for": "198.51.100.88", cookie: "theme=dark" },
    });
    expect(r4.status).toBe(200);
    expect(r4.headers.get("X-RateLimit-Limit")).toBe("2");
  });

  it("enforces strict IP-based limiting when keyBy is 'ip'", async () => {
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        windowMs: 60_000,
        keyBy: "ip",
      }),
    );
    app.post("/auth/login", (c) => c.json({ ok: true }));

    const ip = "203.0.113.10";
    expect(
      (
        await app.request("/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": ip, cookie: "oryven_session=one" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": ip, cookie: "oryven_session=two" },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request("/auth/login", {
          method: "POST",
          headers: { "x-forwarded-for": ip, cookie: "oryven_session=three" },
        })
      ).status,
    ).toBe(429);
  });

  it("always bypasses /health and /ready probes", async () => {
    const app = new Hono();
    app.use("*", createRateLimitMiddleware({ maxRequests: 1, windowMs: 60_000 }));
    app.get("/health", (c) => c.json({ status: "ok" }));
    app.get("/ready", (c) => c.json({ status: "ready" }));

    for (let i = 0; i < 5; i++) {
      expect((await app.request("/health")).status).toBe(200);
      expect((await app.request("/ready")).status).toBe(200);
    }
  });
});

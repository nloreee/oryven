import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createRateLimitMiddleware } from "../rate-limit.ts";

describe("createRateLimitMiddleware", () => {
  it("gives authenticated GET reads a separate higher-capacity bucket than mutations", async () => {
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        readMaxRequests: 4,
        windowMs: 60_000,
        keyBy: "identity",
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

  it("isolates authenticated users sharing the same reverse-proxy IP", async () => {
    const app = new Hono();
    app.use(
      "*",
      createRateLimitMiddleware({
        maxRequests: 2,
        readMaxRequests: 2,
        windowMs: 60_000,
        keyBy: "identity",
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

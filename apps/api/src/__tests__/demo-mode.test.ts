import { resolve } from "node:path";
import { createLogger } from "@oryven/config";
import { createDatabase, runMigrations } from "@oryven/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { OpenIdClientProvider } from "../modules/auth/oidc.ts";
import { seedDemoData } from "../modules/demo/seed.ts";
import { loadDemoCatalogSnapshot } from "../modules/demo/snapshot-loader.ts";

const OWNER_DATABASE_URL =
  process.env.DATABASE_MIGRATE_URL ??
  process.env.DATABASE_URL ??
  "postgres://oryven:oryven@127.0.0.1:5432/oryven";

const APP_ROLE_PASSWORD = process.env.POSTGRES_APP_PASSWORD ?? "oryven_app_dev";

function buildAppRoleUrl(ownerUrl: string, appUser: string, appPassword: string): string {
  const parsed = new URL(ownerUrl);
  parsed.username = appUser;
  parsed.password = appPassword;
  return parsed.toString();
}

function extractCookie(setCookieHeader: string | null, cookieName: string): string {
  const match = new RegExp(`${cookieName}=([^;]+)`).exec(setCookieHeader ?? "");
  if (!match?.[1]) {
    throw new Error(`Missing ${cookieName} cookie in Set-Cookie header`);
  }
  return match[1];
}

let dbAvailable = false;
try {
  const probe = createDatabase(OWNER_DATABASE_URL);
  const res = await probe.checkConnection();
  dbAvailable = res.ok;
  await probe.close();
} catch {
  dbAvailable = false;
}

describe.skipIf(!dbAvailable)("DEMO_MODE Integration (PostgreSQL + RLS)", () => {
  const logger = createLogger({ service: "oryven-demo-test", level: "error", sink: () => {} });
  const cookieName = "oryven_demo_test_session";
  const resetSecret = "test-demo-reset-secret-123456";
  let database: ReturnType<typeof createDatabase>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    await runMigrations(OWNER_DATABASE_URL, {
      appRoleName: "oryven_app",
      appRolePassword: APP_ROLE_PASSWORD,
    });
    const appUrl = buildAppRoleUrl(OWNER_DATABASE_URL, "oryven_app", APP_ROLE_PASSWORD);
    database = createDatabase(appUrl);
    const snapshot = loadDemoCatalogSnapshot(
      resolve(process.cwd(), "infrastructure/demo/catalog-snapshot.json"),
      logger,
    );
    await seedDemoData(database.db, snapshot, logger);

    app = createApp({
      version: "1.2.2-demo-test",
      appUrl: "http://localhost:8081",
      corsOrigin: "http://localhost:8081",
      publicRegistrationEnabled: false,
      rateLimitMax: 500,
      rateLimitWindowMs: 60_000,
      logger,
      checkDatabase: database.checkConnection,
      db: database.db,
      oidcProvider: new OpenIdClientProvider({
        redirectUri: "http://localhost:8081/callback",
        scopes: "openid profile email",
      }),
      sessionCookieName: cookieName,
      sessionCookieSecure: false,
      demoMode: true,
      demoSnapshot: snapshot,
      demoSessionTtlMinutes: 60,
      demoMaxSessions: 50,
      demoResetIntervalMinutes: 60,
      demoResetSecret: resetSecret,
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  it("exposes demoMode=true on /api/v1/system and isolates visitors from each other", async () => {
    const sysRes = await app.request("/api/v1/system");
    expect(sysRes.status).toBe(200);
    const sys = (await sysRes.json()) as {
      demoMode: boolean;
      publicRegistrationEnabled: boolean;
    };
    expect(sys.demoMode).toBe(true);
    expect(sys.publicRegistrationEnabled).toBe(false);

    // Visitor A enters as Alex
    const resA = await app.request("/api/v1/demo/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona: "alex" }),
    });
    expect(resA.status).toBe(200);
    const cookieA = extractCookie(resA.headers.get("set-cookie"), cookieName);
    const bodyA = (await resA.json()) as { user: { id: string; username: string } };
    expect(bodyA.user.username).toMatch(/^demo_guest_alex_/);

    // Visitor B enters as Alex too — must get a completely separate user ID
    const resB = await app.request("/api/v1/demo/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona: "alex" }),
    });
    expect(resB.status).toBe(200);
    const cookieB = extractCookie(resB.headers.get("set-cookie"), cookieName);
    const bodyB = (await resB.json()) as { user: { id: string; username: string } };
    expect(bodyB.user.id).not.toBe(bodyA.user.id);

    // Visitor A creates a collection
    const createColRes = await app.request("/api/v1/collections", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${cookieName}=${cookieA}`,
        Origin: "http://localhost:8081",
      },
      body: JSON.stringify({
        name: "Visitor A Secret List",
        description: "Only Visitor A should see this",
      }),
    });
    expect(createColRes.status).toBe(201);

    // Visitor B lists collections — must NOT see Visitor A's collection
    const listBRes = await app.request("/api/v1/collections", {
      headers: { Cookie: `${cookieName}=${cookieB}` },
    });
    expect(listBRes.status).toBe(200);
    const listB = (await listBRes.json()) as { items: Array<{ name: string }> };
    expect(listB.items.some((c) => c.name === "Visitor A Secret List")).toBe(false);

    // Private notes must NEVER appear in the Community feed
    const feedRes = await app.request("/api/v1/community/feed", {
      headers: { Cookie: `${cookieName}=${cookieA}` },
    });
    expect(feedRes.status).toBe(200);
    const feedText = await feedRes.text();
    expect(feedText).not.toContain("PRIVATE_DEMO_NOTE");

    // Every seeded library item (movies, TV shows, anime) must resolve cleanly on its detail route
    const libRes = await app.request("/api/v1/library?pageSize=50", {
      headers: { Cookie: `${cookieName}=${cookieA}` },
    });
    expect(libRes.status).toBe(200);
    const lib = (await libRes.json()) as {
      items: Array<{ mediaItem: { id: string; mediaType: string } }>;
    };
    expect(lib.items.length).toBeGreaterThan(10);
    for (const entry of lib.items) {
      const endpoint =
        entry.mediaItem.mediaType === "tv_show"
          ? `/api/v1/tv/${entry.mediaItem.id}`
          : `/api/v1/movies/${entry.mediaItem.id}`;
      const detailRes = await app.request(endpoint, {
        headers: { Cookie: `${cookieName}=${cookieA}` },
      });
      expect(detailRes.status, `Detail route ${endpoint} should return 200`).toBe(200);
    }

    // Alex (USER) cannot access admin endpoints; Maya (ADMIN) has read-only admin access
    const alexAdminRes = await app.request("/api/v1/admin/users", {
      headers: { Cookie: `${cookieName}=${cookieA}` },
    });
    expect(alexAdminRes.status).toBe(403);

    const mayaSessionRes = await app.request("/api/v1/demo/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persona: "maya" }),
    });
    expect(mayaSessionRes.status).toBe(200);
    const cookieMaya = extractCookie(mayaSessionRes.headers.get("set-cookie"), cookieName);

    const mayaAdminReadRes = await app.request("/api/v1/admin/users", {
      headers: { Cookie: `${cookieName}=${cookieMaya}` },
    });
    expect(mayaAdminReadRes.status).toBe(200);

    const mayaAdminWriteRes = await app.request("/api/v1/admin/email/settings", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: `${cookieName}=${cookieMaya}`,
        Origin: "http://localhost:8081",
      },
      body: JSON.stringify({ enabled: true }),
    });
    expect(mayaAdminWriteRes.status).toBe(403);
    const mayaWriteBody = (await mayaAdminWriteRes.json()) as { error: { messageCode?: string } };
    expect(mayaWriteBody.error.messageCode).toBe("DEMO_RESTRICTED");
  });

  it("enforces demo reset secret and resets ephemeral visitors cleanly", async () => {
    const unauthorized = await app.request("/api/v1/demo/reset", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-secret" },
    });
    expect(unauthorized.status).toBe(401);

    const okRes = await app.request("/api/v1/demo/reset", {
      method: "POST",
      headers: { Authorization: `Bearer ${resetSecret}` },
    });
    expect(okRes.status).toBe(200);
    const payload = (await okRes.json()) as {
      ok: boolean;
      cleanedVisitors: number;
      catalogItems: number;
      durationMs: number;
    };
    expect(payload.ok).toBe(true);
    expect(payload.catalogItems).toBeGreaterThan(20);
    expect(payload.durationMs).toBeLessThan(10_000);
  });
});

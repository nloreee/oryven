import { resolve } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../../../types.ts";
import { createDemoRestrictionMiddleware } from "../middleware.ts";
import { SnapshotAniListAdapter } from "../snapshot-anilist.ts";
import { buildFallbackDemoSnapshot, loadDemoCatalogSnapshot } from "../snapshot-loader.ts";
import { SnapshotTmdbAdapter } from "../snapshot-tmdb.ts";
import { DEMO_CATALOG_MAX_ITEMS } from "../snapshot-types.ts";

describe("Demo Catalog Snapshot & Adapters", () => {
  it("loads the ~500-media local snapshot and enforces catalog cap", () => {
    const snapshotPath = resolve(process.cwd(), "infrastructure/demo/catalog-snapshot.json");
    const snapshot = loadDemoCatalogSnapshot(snapshotPath);
    const total = snapshot.movies.length + snapshot.tvShows.length + snapshot.anime.length;
    expect(snapshot.version).toBe(1);
    expect(total).toBeGreaterThanOrEqual(400);
    expect(total).toBeLessThanOrEqual(DEMO_CATALOG_MAX_ITEMS + 100);
    expect(snapshot.movies.length).toBeGreaterThan(0);
    expect(snapshot.tvShows.length).toBeGreaterThan(0);
    expect(snapshot.anime.length).toBeGreaterThan(0);
  });

  it("falls back cleanly when configured snapshot path does not exist", () => {
    const snapshot = loadDemoCatalogSnapshot("/nonexistent/path/snapshot.json");
    expect(snapshot.version).toBe(1);
    expect(snapshot.movies.length).toBeGreaterThan(0);
  });

  it("serves offline TMDB search, trending, details, seasons, and extras", async () => {
    const snapshot = buildFallbackDemoSnapshot();
    const adapter = new SnapshotTmdbAdapter(snapshot);
    expect(adapter.isConfigured).toBe(true);

    const search = await adapter.searchMulti({ query: "Dune" });
    expect(search.items.some((i) => i.tmdbId === "693134")).toBe(true);

    const trending = await adapter.getTrending({ type: "all", page: 1 });
    expect(trending.items.length).toBeGreaterThan(0);

    const movie = await adapter.getMovieDetails("693134");
    expect(movie?.title).toBe("Dune: Part Two");

    const tv = await adapter.getTvShowDetails("95396");
    expect(tv?.title).toBe("Severance");

    const season = await adapter.getTvSeasonDetails("95396", 1);
    expect(season?.episodes.length).toBe(9);

    const extras = await adapter.getMediaExtras("movie", "693134");
    expect(extras.recommendations.length).toBeGreaterThan(0);
  });

  it("serves offline AniList trending, search, and details", async () => {
    const snapshot = buildFallbackDemoSnapshot();
    const anilist = new SnapshotAniListAdapter(snapshot);

    const trending = await anilist.getTrending({ page: 1 });
    expect(trending.items[0]?.anilistId).toBe("154587");

    const search = await anilist.search({ query: "Frieren" });
    expect(search.items.length).toBe(1);

    const detail = await anilist.getDetails("154587");
    expect(detail.title).toContain("Frieren");
  });
});

describe("DEMO_MODE Restriction Middleware", () => {
  function makeGuardedApp() {
    const app = new Hono<AppEnv>();
    app.use("/api/v1/*", createDemoRestrictionMiddleware());
    app.all("/api/v1/*", (c) => c.json({ ok: true }, 200));
    return app;
  }

  it("blocks admin, audit, auth, email, uploads, plugins, webhooks, and public community writes", async () => {
    const app = makeGuardedApp();
    const blocked: Array<[string, string, Record<string, unknown>?]> = [
      ["POST", "/api/v1/admin/settings"],
      ["PATCH", "/api/v1/admin/email/settings"],
      ["DELETE", "/api/v1/admin/plugins/test"],
      ["GET", "/api/v1/admin/plugins/github/oauth/start"],
      ["GET", "/api/v1/auth/login"],
      ["POST", "/api/v1/auth/register"],
      ["POST", "/api/v1/bootstrap/local"],
      ["POST", "/api/v1/email/test"],
      ["POST", "/api/v1/users/me/avatar"],
      ["POST", "/api/v1/users/me/password"],
      ["DELETE", "/api/v1/users/me"],
      ["POST", "/api/v1/users/me/api-keys"],
      ["POST", "/api/v1/users/invites"],
      ["POST", "/api/v1/plugins/install"],
      ["POST", "/api/v1/notifications/channels"],
      ["PATCH", "/api/v1/community/privacy"],
      ["POST", "/api/v1/community/reviews"],
      ["POST", "/api/v1/community/comments"],
      ["POST", "/api/v1/community/polls"],
      ["POST", "/api/v1/community/reports"],
      ["PATCH", "/api/v1/users/me", { email: "attacker@example.com" }],
      ["PATCH", "/api/v1/users/me", { username: "hacked" }],
    ];

    for (const [method, path, body] of blocked) {
      const res = await app.request(path, {
        method,
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      expect(res.status, `${method} ${path} should be 403`).toBe(403);
      const json = (await res.json()) as { error: { messageCode?: string } };
      expect(json.error.messageCode).toBe("DEMO_RESTRICTED");
    }
  });

  it("allows safe sandbox reads and personal tracking writes", async () => {
    const app = makeGuardedApp();
    const allowed: Array<[string, string, Record<string, unknown>?]> = [
      ["POST", "/api/v1/demo/session"],
      ["GET", "/api/v1/demo/status"],
      ["GET", "/api/v1/library"],
      ["POST", "/api/v1/library"],
      ["POST", "/api/v1/activity/watches"],
      ["POST", "/api/v1/collections"],
      ["GET", "/api/v1/calendar"],
      ["GET", "/api/v1/community/feed"],
      ["POST", "/api/v1/community/follows/marco_cine"],
      ["PATCH", "/api/v1/users/me", { locale: "it" }],
    ];

    for (const [method, path, body] of allowed) {
      const res = await app.request(path, {
        method,
        ...(body
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
      expect(res.status, `${method} ${path} should be allowed`).toBe(200);
    }
  });
});

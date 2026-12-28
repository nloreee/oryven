import { resolve } from "node:path";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Logger } from "@oryven/config";
import type { OryvenDatabase } from "@oryven/database";
import type { ApiErrorResponse } from "@oryven/shared";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { createCsrfMiddleware } from "./middleware/csrf.ts";
import { createErrorHandler, createNotFoundHandler } from "./middleware/error-handler.ts";
import { createRateLimitMiddleware } from "./middleware/rate-limit.ts";
import { createRequestLoggerMiddleware } from "./middleware/request-logger.ts";
import { registerActivityRoutes } from "./modules/activity/routes.ts";
import type { AniListAnimeSummary, MetadataProviderAdapter } from "./modules/anime/anilist.ts";
import { registerAnimeRoutes } from "./modules/anime/routes.ts";
import { createAuditMiddleware } from "./modules/audit/middleware.ts";
import { registerAuditRoutes } from "./modules/audit/routes.ts";
import type { OidcProviderClient } from "./modules/auth/oidc.ts";
import { registerAuthRoutes } from "./modules/auth/routes.ts";
import { AuthService } from "./modules/auth/service.ts";
import {
  createRequireAuthMiddleware,
  extractRawSessionToken,
} from "./modules/authorization/middleware.ts";
import { registerCalendarRoutes } from "./modules/calendar/routes.ts";
import { registerCatalogRoutes } from "./modules/catalog/routes.ts";
import { registerCollectionsRoutes } from "./modules/collections/routes.ts";
import { registerCommunityRoutes } from "./modules/community/routes.ts";
import { createDemoRestrictionMiddleware } from "./modules/demo/middleware.ts";
import { registerDemoRoutes } from "./modules/demo/routes.ts";
import { SnapshotAniListAdapter } from "./modules/demo/snapshot-anilist.ts";
import { loadDemoCatalogSnapshot } from "./modules/demo/snapshot-loader.ts";
import { SnapshotTmdbAdapter } from "./modules/demo/snapshot-tmdb.ts";
import type { DemoCatalogSnapshot } from "./modules/demo/snapshot-types.ts";
import { registerEmailRoutes } from "./modules/email/routes.ts";
import { registerExportRoutes } from "./modules/export/routes.ts";
import { registerHealthRoutes } from "./modules/health/routes.ts";
import { registerLibraryRoutes } from "./modules/library/routes.ts";
import { registerMoviesRoutes } from "./modules/movies/routes.ts";
import { type TmdbAdapterClient, TmdbProviderAdapter } from "./modules/movies/tmdb.ts";
import { registerNotificationsRoutes } from "./modules/notifications/routes.ts";
import { registerPluginsRoutes } from "./modules/plugins/routes.ts";
import { createRealtimeMutationMiddleware } from "./modules/realtime/middleware.ts";
import { registerRealtimeRoutes } from "./modules/realtime/routes.ts";
import { registerStatisticsRoutes } from "./modules/statistics/routes.ts";
import { registerTvRoutes } from "./modules/tv/routes.ts";
import { registerUpdatesRoutes } from "./modules/updates/routes.ts";
import { registerUsersRoutes } from "./modules/users/routes.ts";
import type { AppEnv } from "./types.ts";

export interface CreateAppOptions {
  version: string;
  appUrl: string;
  legalControllerName?: string;
  legalContactEmail?: string;
  corsOrigin: string;
  publicRegistrationEnabled: boolean;
  rateLimitMax: number;
  rateLimitReadMax?: number;
  authRateLimitMax?: number;
  rateLimitWindowMs: number;
  logger: Logger;
  checkDatabase: () => Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  db?: OryvenDatabase;
  oidcProvider?: OidcProviderClient;
  oidcRedirectUri?: string;
  tmdbAdapter?: TmdbAdapterClient;
  anilistAdapter?: MetadataProviderAdapter<AniListAnimeSummary, AniListAnimeSummary>;
  dataDir?: string;
  sessionCookieName?: string;
  sessionCookieSecure?: boolean;
  sessionTtlSeconds?: number;
  githubOAuthClientId?: string;
  githubOAuthClientSecret?: string;
  demoMode?: boolean;
  demoSnapshot?: DemoCatalogSnapshot;
  demoSessionTtlMinutes?: number;
  demoMaxSessions?: number;
  demoResetIntervalMinutes?: number;
  demoResetSecret?: string;
}

/**
 * Builds the modular-monolith Hono + OpenAPI application.
 */
export function createApp(options: CreateAppOptions): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const requestId = c.get("requestId");
        const body: ApiErrorResponse = {
          error: {
            code: "VALIDATION_ERROR",
            message: "Request validation failed",
            requestId,
            details: result.error.flatten(),
          },
        };
        return c.json(body, 400);
      }
      return undefined;
    },
  });

  app.use("*", secureHeaders());
  // Enforce non-indexability header across all responses (PD-028)
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Robots-Tag", "noindex, nofollow, noarchive");
  });
  app.use(
    "*",
    cors({
      origin: options.corsOrigin.split(",").map((origin) => origin.trim()),
      credentials: true,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-Request-Id",
        "Idempotency-Key",
        "X-Oryven-Locale",
        "X-Oryven-Import",
      ],
      exposeHeaders: [
        "X-Request-Id",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
        "Retry-After",
      ],
    }),
  );
  app.use("*", createRequestLoggerMiddleware(options.logger));

  const authService =
    options.db && options.oidcProvider
      ? new AuthService({
          db: options.db,
          oidcProvider: options.oidcProvider,
          publicRegistrationEnabled: options.publicRegistrationEnabled,
          sessionTtlSeconds: options.sessionTtlSeconds ?? 604_800,
          dataDir: options.dataDir,
        })
      : null;

  app.use(
    "*",
    createRateLimitMiddleware({
      maxRequests: options.rateLimitMax,
      readMaxRequests: options.rateLimitReadMax ?? Math.max(options.rateLimitMax * 2, 600),
      windowMs: options.rateLimitWindowMs,
      importMaxRequests: Math.max(options.rateLimitMax * 5, 1500),
      keyBy: "identity",
      sessionCookieName: options.sessionCookieName ?? "oryven_session",
      verifyCredential: authService
        ? async (rawToken) => {
            const resolved = await authService.authenticateToken(rawToken);
            return resolved ? `user:${resolved.user.id}` : null;
          }
        : undefined,
    }),
  );

  app.notFound(createNotFoundHandler(options.appUrl));
  app.onError(createErrorHandler(options.logger, options.appUrl, options.db));

  registerHealthRoutes(app, {
    version: options.version,
    publicRegistrationEnabled: options.demoMode ? false : options.publicRegistrationEnabled,
    demoMode: options.demoMode,
    demoResetIntervalMinutes: options.demoResetIntervalMinutes,
    legalControllerName: options.legalControllerName ?? null,
    legalContactEmail: options.legalContactEmail ?? null,
    checkDatabase: options.checkDatabase,
  });

  if (options.db && options.oidcProvider && authService) {
    const cookieName = options.sessionCookieName ?? "oryven_session";
    const corsOrigins = options.corsOrigin.split(",").map((origin) => origin.trim());
    const authRateLimiter = createRateLimitMiddleware({
      maxRequests: options.authRateLimitMax ?? 20,
      windowMs: options.rateLimitWindowMs,
      keyBy: "ip",
    });

    app.use("/api/v1/auth/login", authRateLimiter);
    app.use("/api/v1/auth/login/local", authRateLimiter);
    app.use("/api/v1/auth/register", authRateLimiter);
    app.use("/api/v1/auth/callback", authRateLimiter);
    app.use("/api/v1/auth/magic-link/request", authRateLimiter);
    app.use("/api/v1/auth/magic-link/verify", authRateLimiter);
    app.use("/api/v1/auth/password-reset/request", authRateLimiter);
    app.use("/api/v1/auth/password-reset/confirm", authRateLimiter);
    app.use("/api/v1/auth/email-change/confirm", authRateLimiter);
    app.use("/api/v1/bootstrap/start", authRateLimiter);
    app.use("/api/v1/bootstrap/local", authRateLimiter);
    if (options.demoMode) {
      app.use("/api/v1/demo/session", authRateLimiter);
      app.use("/api/v1/*", createDemoRestrictionMiddleware());
    }
    app.use(
      "/api/v1/*",
      createCsrfMiddleware({
        sessionCookieName: cookieName,
        allowedOrigins: [options.appUrl, ...corsOrigins],
      }),
    );
    app.use(
      "/api/v1/*",
      createRealtimeMutationMiddleware({
        db: options.db,
        pluginsRootDir: resolve(
          options.dataDir ?? process.env.DATA_DIR ?? "/var/lib/oryven",
          "plugins",
        ),
        logger: options.logger,
      }),
    );
    app.use(
      "/api/v1/*",
      createAuditMiddleware({
        db: options.db,
        logger: options.logger,
      }),
    );

    const requireAuth = createRequireAuthMiddleware(authService, cookieName);

    registerAuthRoutes(app, {
      authService,
      requireAuth,
      sessionCookieName: cookieName,
      sessionCookieSecure: options.sessionCookieSecure ?? false,
      oidcRedirectUri: options.oidcRedirectUri ?? `${options.appUrl}/api/v1/auth/callback`,
      appUrl: options.appUrl,
      db: options.db,
      logger: options.logger,
      demoMode: options.demoMode,
      demoResetIntervalMinutes: options.demoResetIntervalMinutes,
    });

    registerUsersRoutes(app, {
      db: options.db,
      requireAuth,
      publicRegistrationEnabled: options.publicRegistrationEnabled,
      logger: options.logger,
      appUrl: options.appUrl,
    });

    registerAuditRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerCatalogRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerLibraryRoutes(app, {
      db: options.db,
      requireAuth,
    });

    const demoSnapshot = options.demoMode
      ? (options.demoSnapshot ?? loadDemoCatalogSnapshot(undefined, options.logger))
      : null;

    if (options.demoMode && demoSnapshot) {
      registerDemoRoutes(app, {
        db: options.db,
        snapshot: demoSnapshot,
        sessionCookieName: cookieName,
        sessionCookieSecure: options.sessionCookieSecure ?? false,
        sessionTtlMinutes: options.demoSessionTtlMinutes ?? 120,
        maxSessions: options.demoMaxSessions ?? 200,
        resetIntervalMinutes: options.demoResetIntervalMinutes ?? 60,
        resetSecret: options.demoResetSecret,
        logger: options.logger,
      });
    }

    const tmdb =
      options.tmdbAdapter ??
      (demoSnapshot ? new SnapshotTmdbAdapter(demoSnapshot) : new TmdbProviderAdapter());
    const anilist =
      options.anilistAdapter ??
      (demoSnapshot ? new SnapshotAniListAdapter(demoSnapshot) : undefined);

    registerMoviesRoutes(app, {
      db: options.db,
      tmdb,
      requireAuth,
    });

    registerTvRoutes(app, {
      db: options.db,
      tmdb,
      requireAuth,
    });

    registerAnimeRoutes(app, {
      db: options.db,
      requireAuth,
      anilist,
    });

    registerActivityRoutes(app, {
      db: options.db,
      requireAuth,
      tmdb,
    });

    registerCollectionsRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerCalendarRoutes(app, {
      db: options.db,
      requireAuth,
      tmdb,
    });

    registerNotificationsRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerEmailRoutes(app, {
      db: options.db,
      logger: options.logger,
      appUrl: options.appUrl,
      requireAuth,
      sessionCookieName: cookieName,
      sessionCookieSecure: options.sessionCookieSecure ?? false,
      sessionTtlSeconds: options.sessionTtlSeconds,
    });

    registerStatisticsRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerExportRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerCommunityRoutes(app, {
      db: options.db,
      requireAuth,
    });

    registerRealtimeRoutes(app, {
      requireAuth,
    });

    registerUpdatesRoutes(app, {
      db: options.db,
      currentVersion: options.version,
      logger: options.logger,
      requireAuth,
    });

    registerPluginsRoutes(app, {
      db: options.db,
      tmdb,
      requireAuth,
      resolveOptionalAuth: async (c) => {
        const raw = extractRawSessionToken(c, cookieName);
        if (!raw) return null;
        const resolved = await authService.authenticateToken(raw);
        if (!resolved) return null;
        return { userId: resolved.user.id, role: resolved.user.role };
      },
      dataDir: options.dataDir,
      appUrl: options.appUrl,
      githubOAuthClientId: options.githubOAuthClientId,
      githubOAuthClientSecret: options.githubOAuthClientSecret,
      sessionCookieName: cookieName,
      sessionCookieSecure: options.sessionCookieSecure,
      sessionTtlSeconds: options.sessionTtlSeconds,
    });
  }

  app.doc("/api/v1/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Oryven API",
      version: options.version,
      description:
        "Self-hosted, multi-user media tracking platform API (v1.0.0-rc.1). Complete personal tracking, statistics, exports, local community, moderation, and out-of-process plugin host.",
    },
    servers: [{ url: "/" }],
  });

  return app;
}

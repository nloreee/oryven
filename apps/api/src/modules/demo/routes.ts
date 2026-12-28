import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Logger } from "@oryven/config";
import type { OryvenDatabase } from "@oryven/database";
import { apiErrorSchema, authMeResponseSchema } from "@oryven/shared";
import { setCookie } from "hono/cookie";
import type { AppEnv } from "../../types.ts";
import { extractRequestIp } from "../audit/service.ts";
import { constantTimeEqual } from "../auth/crypto.ts";
import { toUserProfileDto } from "../auth/routes.ts";
import {
  countActiveDemoVisitors,
  createEphemeralDemoVisitor,
  type DemoPersona,
  getDemoSeedState,
  resetDemoData,
} from "./seed.ts";
import type { DemoCatalogSnapshot } from "./snapshot-types.ts";

export interface DemoRoutesDeps {
  db: OryvenDatabase;
  snapshot: DemoCatalogSnapshot;
  sessionCookieName: string;
  sessionCookieSecure: boolean;
  sessionTtlMinutes: number;
  maxSessions: number;
  resetIntervalMinutes: number;
  resetSecret?: string;
  logger?: Logger;
}

const demoSessionRequestSchema = z
  .object({
    persona: z.enum(["alex", "maya"]).optional().default("alex"),
  })
  .optional();

export function registerDemoRoutes(app: OpenAPIHono<AppEnv>, deps: DemoRoutesDeps): void {
  const createDemoSessionRoute = createRoute({
    method: "post",
    path: "/api/v1/demo/session",
    tags: ["Demo"],
    summary: "Create an isolated ephemeral sandbox session for a demo visitor (no credentials)",
    request: {
      body: {
        required: false,
        content: {
          "application/json": {
            schema: demoSessionRequestSchema,
          },
        },
      },
    },
    responses: {
      200: {
        description: "Demo sandbox session created and cookie issued",
        content: { "application/json": { schema: authMeResponseSchema } },
      },
      429: {
        description: "Rate limited",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(createDemoSessionRoute, async (c) => {
    let persona: DemoPersona = "alex";
    try {
      const body = await c.req.json().catch(() => null);
      if (body && typeof body === "object" && (body as { persona?: string }).persona === "maya") {
        persona = "maya";
      }
    } catch {
      // Default to alex
    }

    const result = await createEphemeralDemoVisitor(deps.db, {
      persona,
      ttlMinutes: deps.sessionTtlMinutes,
      maxSessions: deps.maxSessions,
      userAgent: c.req.header("user-agent") ?? null,
      ipAddress: extractRequestIp(c),
    });

    setCookie(c, deps.sessionCookieName, result.rawToken, {
      httpOnly: true,
      sameSite: "Lax",
      secure: deps.sessionCookieSecure,
      path: "/",
      expires: result.session.expiresAt,
    });

    return c.json(
      {
        user: toUserProfileDto(result.user),
        session: {
          id: result.session.id,
          userAgent: result.session.userAgent,
          ipAddress: result.session.ipAddress,
          lastSeenAt: result.session.lastSeenAt.toISOString(),
          expiresAt: result.session.expiresAt.toISOString(),
          createdAt: result.session.createdAt.toISOString(),
          isCurrent: true,
        },
      },
      200,
    );
  });

  app.get("/api/v1/demo/status", async (c) => {
    const activeSandboxSessions = await countActiveDemoVisitors(deps.db);
    const state = getDemoSeedState();
    return c.json(
      {
        demoMode: true,
        activeSandboxSessions,
        maxSessions: deps.maxSessions,
        sessionTtlMinutes: deps.sessionTtlMinutes,
        resetIntervalMinutes: deps.resetIntervalMinutes,
        catalog: {
          movies: deps.snapshot.movies.length,
          tvShows: deps.snapshot.tvShows.length,
          anime: deps.snapshot.anime.length,
          total:
            deps.snapshot.movies.length + deps.snapshot.tvShows.length + deps.snapshot.anime.length,
          generatedAt: deps.snapshot.generatedAt,
          source: deps.snapshot.source,
        },
        reset: state,
      },
      200,
    );
  });

  app.post("/api/v1/demo/reset", async (c) => {
    if (!deps.resetSecret) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "Remote demo reset endpoint is not configured (set DEMO_RESET_SECRET).",
            requestId: c.get("requestId"),
          },
        },
        403,
      );
    }

    const authHeader = c.req.header("authorization") ?? "";
    const token = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    if (!token || !constantTimeEqual(token, deps.resetSecret)) {
      return c.json(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid demo reset secret.",
            requestId: c.get("requestId"),
          },
        },
        401,
      );
    }

    const outcome = await resetDemoData(deps.db, deps.snapshot, deps.logger);
    return c.json({ ok: true, ...outcome }, 200);
  });
}

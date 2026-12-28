import type { ApiErrorResponse } from "@oryven/shared";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../../types.ts";

interface BlockedRule {
  methods: readonly string[] | "*";
  pattern: RegExp;
  reason: string;
}

/**
 * Generic DEMO_MODE guard rules.
 * Blocks administrative, destructive, credential-changing, upload, outbound-network,
 * and public-community griefing mutations while keeping all personal tracking features
 * (library, episodes, ratings, private notes, collections, reminders, calendar, search,
 * follow/unfollow) fully functional inside each visitor's isolated sandbox.
 */
const DEMO_BLOCKED_RULES: readonly BlockedRule[] = [
  // Admin endpoints: allow GET for read-only Admin Panel preview (Maya persona), block all mutations
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/admin(\/|$)/,
    reason: "Admin changes are disabled in the public demo (read-only preview).",
  },
  // Block external GitHub OAuth / repo listing even on GET
  {
    methods: "*",
    pattern: /^\/api\/v1\/admin\/plugins\/github\/(oauth|repos)(\/|$)/,
    reason: "External GitHub integration is disabled in demo mode.",
  },
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/audit(\/|$)/,
    reason: "Audit log mutations are disabled in demo mode.",
  },
  // Instance bootstrap, OIDC, registration, password reset, magic links
  {
    methods: "*",
    pattern: /^\/api\/v1\/bootstrap\/(start|local)(\/|$)/,
    reason: "Instance bootstrap is disabled in demo mode.",
  },
  {
    methods: "*",
    pattern:
      /^\/api\/v1\/auth\/(login|callback|register|magic-link|password-reset|email-change)(\/|$)/,
    reason:
      "External authentication and registration are disabled in demo mode. Use one-click demo login instead.",
  },
  // Email / SMTP configuration and sending
  {
    methods: "*",
    pattern: /^\/api\/v1\/email(\/|$)/,
    reason: "Outbound email is disabled in demo mode.",
  },
  // File/avatar uploads & sensitive account mutations
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/users\/me\/avatar(\/|$)/,
    reason: "File uploads are disabled in demo mode.",
  },
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/users\/me\/(password|api-keys|identities)(\/|$)/,
    reason: "Credential and API key management are disabled in demo mode.",
  },
  {
    methods: ["DELETE"],
    pattern: /^\/api\/v1\/users\/me\/?$/,
    reason: "Account deletion is disabled in demo mode.",
  },
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/users\/invites(\/|$)/,
    reason: "User invitations are disabled in demo mode.",
  },
  // Plugin installation, upload, configuration, and custom plugin writes
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/plugins(\/|$)/,
    reason: "Plugin installation and configuration are disabled in demo mode.",
  },
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/p(\/|$)/,
    reason: "Plugin write endpoints are disabled in demo mode.",
  },
  // Outbound webhooks / external notification channels
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/notifications\/(channels|instance-channels)(\/|$)/,
    reason: "Outbound webhook and notification channels are disabled in demo mode.",
  },
  // Anti-grief: prevent ephemeral visitors from publishing persistent public content visible to others
  {
    methods: ["POST", "PUT", "PATCH", "DELETE"],
    pattern: /^\/api\/v1\/community\/(privacy|reviews|comments|polls|reports)(\/|$)/,
    reason: "Publishing public community content or changing visibility is disabled in demo mode.",
  },
];

export function createDemoRestrictionMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    const pathname = c.req.path;

    for (const rule of DEMO_BLOCKED_RULES) {
      if (rule.methods !== "*" && !rule.methods.includes(method)) {
        continue;
      }
      if (rule.pattern.test(pathname)) {
        const body: ApiErrorResponse = {
          error: {
            code: "FORBIDDEN",
            messageCode: "DEMO_RESTRICTED",
            message: rule.reason,
            requestId: c.get("requestId"),
          },
        };
        return c.json(body, 403);
      }
    }

    // Prevent changing email or username on PATCH /api/v1/users/me while still allowing locale / display prefs
    if (method === "PATCH" && /^\/api\/v1\/users\/me\/?$/.test(pathname)) {
      const cloned = c.req.raw.clone();
      try {
        const parsed = (await cloned.json()) as Record<string, unknown>;
        if (
          parsed &&
          typeof parsed === "object" &&
          ("email" in parsed || "username" in parsed || "avatarUrl" in parsed)
        ) {
          const body: ApiErrorResponse = {
            error: {
              code: "FORBIDDEN",
              messageCode: "DEMO_RESTRICTED",
              message: "Changing email, username, or avatar is disabled in demo mode.",
              requestId: c.get("requestId"),
            },
          };
          return c.json(body, 403);
        }
      } catch {
        // Ignore non-JSON bodies; downstream validator handles them
      }
    }

    await next();
  };
}

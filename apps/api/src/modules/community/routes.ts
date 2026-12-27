import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import {
  collectionCollaborators,
  collectionItems,
  collections,
  mediaActivity,
  mediaItems,
  moderationActions,
  moderationAppeals,
  moderationReports,
  type OryvenDatabase,
  polls,
  reviews,
  socialComments,
  socialReactions,
  tvEpisodes,
  userBlocks,
  userFollows,
  userFriendships,
  userMedia,
  userMutes,
  userPrivacySettings,
  users,
  withSystemBypassRls,
  withUserContext,
} from "@oryven/database";
import {
  apiErrorSchema,
  type CommunityFeedItem,
  communityFeedKindFilterSchema,
  communityFeedResponseSchema,
  communityFeedScopeSchema,
  communityMemberSummarySchema,
  communityProfileResponseSchema,
  createCommentSchema,
  createModerationAppealSchema,
  createModerationReportSchema,
  privacySettingsSchema,
  type ReactionType,
  resolveModerationReportSchema,
  reviewItemSchema,
  socialCommentSchema,
  toggleReactionSchema,
  updatePrivacySettingsSchema,
  upsertReviewSchema,
} from "@oryven/shared";
import { and, asc, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../../types.ts";
import { getAuthContext, requireRole } from "../authorization/middleware.ts";
import { createUserNotification } from "../notifications/inbox.ts";
import {
  batchRelationAndPrivacy,
  canViewSection,
  getBlockedUserIds,
  getMutedUserIds,
  getMutualFriendIds,
  getPrivacySettings,
  getRelationContext,
  isBlockedBetween,
  normalizeVisibility,
} from "./privacy.ts";

export interface CommunityRoutesDeps {
  db: OryvenDatabase;
  requireAuth: MiddlewareHandler<AppEnv>;
}

const uuidSchema = z.string().uuid();

async function ensureUserExists(db: OryvenDatabase, userId: string): Promise<boolean> {
  if (!uuidSchema.safeParse(userId).success) {
    return false;
  }
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isActive, true)))
    .limit(1);
  return Boolean(row);
}

async function isCommunityTargetVisible(
  db: OryvenDatabase,
  viewerId: string,
  targetType: "review" | "comment" | "collection" | "poll",
  targetId: string,
): Promise<boolean> {
  if (targetType === "review") {
    const [review] = await db
      .select({
        userId: reviews.userId,
        visibility: reviews.visibility,
        isHidden: reviews.isHidden,
        authorActive: users.isActive,
      })
      .from(reviews)
      .innerJoin(users, eq(reviews.userId, users.id))
      .where(eq(reviews.id, targetId))
      .limit(1);
    if (!review || review.isHidden || !review.authorActive) {
      return false;
    }
    if (review.userId === viewerId) {
      return true;
    }
    if (await isBlockedBetween(db, viewerId, review.userId)) {
      return false;
    }
    const [relation, privacy] = await Promise.all([
      getRelationContext(db, viewerId, review.userId),
      getPrivacySettings(db, review.userId),
    ]);
    return (
      canViewSection(normalizeVisibility(review.visibility), relation) &&
      canViewSection(privacy.reviewsVisibility, relation)
    );
  }

  if (targetType === "collection") {
    const collection = await withSystemBypassRls(db, async (tx) => {
      const [row] = await tx
        .select({
          id: collections.id,
          userId: collections.userId,
          visibility: collections.visibility,
          ownerActive: users.isActive,
        })
        .from(collections)
        .innerJoin(users, eq(collections.userId, users.id))
        .where(eq(collections.id, targetId))
        .limit(1);
      return row ?? null;
    });
    if (!collection || !collection.ownerActive) {
      return false;
    }
    if (collection.userId === viewerId) {
      return true;
    }
    if (await isBlockedBetween(db, viewerId, collection.userId)) {
      return false;
    }
    const [collab] = await db
      .select({ id: collectionCollaborators.id })
      .from(collectionCollaborators)
      .where(
        and(
          eq(collectionCollaborators.collectionId, collection.id),
          eq(collectionCollaborators.userId, viewerId),
          eq(collectionCollaborators.status, "accepted"),
        ),
      )
      .limit(1);
    if (collab) {
      return true;
    }
    const [relation, privacy] = await Promise.all([
      getRelationContext(db, viewerId, collection.userId),
      getPrivacySettings(db, collection.userId),
    ]);
    return (
      canViewSection(normalizeVisibility(collection.visibility), relation) &&
      canViewSection(privacy.listsVisibility, relation)
    );
  }

  if (targetType === "poll") {
    const [poll] = await db
      .select({
        creatorId: polls.creatorId,
        isHidden: polls.isHidden,
        creatorActive: users.isActive,
      })
      .from(polls)
      .innerJoin(users, eq(polls.creatorId, users.id))
      .where(eq(polls.id, targetId))
      .limit(1);
    if (!poll || poll.isHidden || !poll.creatorActive) {
      return false;
    }
    if (poll.creatorId === viewerId) {
      return true;
    }
    return !(await isBlockedBetween(db, viewerId, poll.creatorId));
  }

  // targetType === "comment"
  const [comment] = await db
    .select({
      userId: socialComments.userId,
      targetType: socialComments.targetType,
      targetId: socialComments.targetId,
      isHidden: socialComments.isHidden,
    })
    .from(socialComments)
    .where(eq(socialComments.id, targetId))
    .limit(1);
  if (!comment || comment.isHidden) {
    return false;
  }
  if (comment.userId !== viewerId && (await isBlockedBetween(db, viewerId, comment.userId))) {
    return false;
  }
  if (
    comment.targetType === "review" ||
    comment.targetType === "collection" ||
    comment.targetType === "poll"
  ) {
    return isCommunityTargetVisible(db, viewerId, comment.targetType, comment.targetId);
  }
  return false;
}

async function resolveModerationActionSubjectUserId(
  db: OryvenDatabase,
  action: { targetType: string; targetId: string },
): Promise<string | null> {
  if (action.targetType === "user") {
    return action.targetId;
  }
  if (action.targetType === "review") {
    const [row] = await db
      .select({ userId: reviews.userId })
      .from(reviews)
      .where(eq(reviews.id, action.targetId))
      .limit(1);
    return row?.userId ?? null;
  }
  if (action.targetType === "comment") {
    const [row] = await db
      .select({ userId: socialComments.userId })
      .from(socialComments)
      .where(eq(socialComments.id, action.targetId))
      .limit(1);
    return row?.userId ?? null;
  }
  if (action.targetType === "poll") {
    const [row] = await db
      .select({ creatorId: polls.creatorId })
      .from(polls)
      .where(eq(polls.id, action.targetId))
      .limit(1);
    return row?.creatorId ?? null;
  }
  if (action.targetType === "collection") {
    return withSystemBypassRls(db, async (tx) => {
      const [row] = await tx
        .select({ userId: collections.userId })
        .from(collections)
        .where(eq(collections.id, action.targetId))
        .limit(1);
      return row?.userId ?? null;
    });
  }
  return null;
}

/**
 * Local instance community, social interactions, polls, feed, and complete moderation
 * (PD-017â€“PD-020, PD-026â€“PD-039). Zero anonymous access: every route requires authentication.
 */
export function registerCommunityRoutes(app: OpenAPIHono<AppEnv>, deps: CommunityRoutesDeps): void {
  app.use("/api/v1/community/*", deps.requireAuth);
  app.use("/api/v1/moderation/*", deps.requireAuth);

  // â”€â”€ Privacy Settings (PD-026, PD-027, PD-030, PD-036) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const getPrivacyRoute = createRoute({
    method: "get",
    path: "/api/v1/community/privacy",
    tags: ["Community"],
    summary: "Read authenticated user's per-section privacy and auto-publish settings",
    responses: {
      200: {
        description: "Privacy settings",
        content: { "application/json": { schema: privacySettingsSchema } },
      },
    },
  });

  app.openapi(getPrivacyRoute, async (c) => {
    const auth = getAuthContext(c);
    const settings = await getPrivacySettings(deps.db, auth.user.id);
    return c.json(settings, 200);
  });

  const updatePrivacyRoute = createRoute({
    method: "patch",
    path: "/api/v1/community/privacy",
    tags: ["Community"],
    summary: "Update per-section privacy, follow approval, bio, and activity auto-publishing",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: updatePrivacySettingsSchema } },
      },
    },
    responses: {
      200: {
        description: "Updated privacy settings",
        content: { "application/json": { schema: privacySettingsSchema } },
      },
    },
  });

  app.openapi(updatePrivacyRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");
    const current = await getPrivacySettings(deps.db, auth.user.id);
    const next = {
      bio: body.bio !== undefined ? body.bio : current.bio,
      profileVisibility: body.profileVisibility ?? current.profileVisibility,
      libraryVisibility: body.libraryVisibility ?? current.libraryVisibility,
      activityVisibility: body.activityVisibility ?? current.activityVisibility,
      reviewsVisibility: body.reviewsVisibility ?? current.reviewsVisibility,
      listsVisibility: body.listsVisibility ?? current.listsVisibility,
      requireFollowApproval: body.requireFollowApproval ?? current.requireFollowApproval,
      autoPublishActivity: body.autoPublishActivity ?? current.autoPublishActivity,
    };

    await deps.db
      .insert(userPrivacySettings)
      .values({ userId: auth.user.id, ...next, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: userPrivacySettings.userId,
        set: { ...next, updatedAt: new Date() },
      });

    return c.json(next, 200);
  });

  // â”€â”€ Member Directory & Profiles (PD-027, PD-031) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const listMembersRoute = createRoute({
    method: "get",
    path: "/api/v1/community/members",
    tags: ["Community"],
    summary: "Search non-blocked instance members whose profile is visible to the caller",
    request: {
      query: z.object({
        q: z.string().trim().max(100).optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(50),
      }),
    },
    responses: {
      200: {
        description: "Visible community members",
        content: {
          "application/json": {
            schema: z.object({
              items: z.array(communityMemberSummarySchema),
              page: z.number().int().min(1).optional(),
              pageSize: z.number().int().min(1).optional(),
              hasMore: z.boolean().optional(),
            }),
          },
        },
      },
    },
  });

  app.openapi(listMembersRoute, async (c) => {
    const auth = getAuthContext(c);
    const { q, page, pageSize } = c.req.valid("query");
    const blocked = await getBlockedUserIds(deps.db, auth.user.id);
    const offset = (page - 1) * pageSize;

    const rows = await deps.db
      .select({
        user: users,
        privacy: userPrivacySettings,
      })
      .from(users)
      .leftJoin(userPrivacySettings, eq(users.id, userPrivacySettings.userId))
      .where(
        and(
          eq(users.isActive, true),
          ne(users.id, auth.user.id),
          ...(q ? [or(ilike(users.username, `%${q}%`), ilike(users.displayName, `%${q}%`))] : []),
        ),
      )
      .orderBy(asc(users.username))
      .limit(pageSize + 1)
      .offset(offset);

    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
    const nonBlockedRows = pageRows.filter((row) => !blocked.has(row.user.id));
    const batchCtx = await batchRelationAndPrivacy(
      deps.db,
      auth.user.id,
      nonBlockedRows.map((r) => r.user.id),
    );

    const items = [];
    for (const row of nonBlockedRows) {
      const relation = batchCtx.getRelation(row.user.id);
      const profileVis = normalizeVisibility(row.privacy?.profileVisibility ?? "community");
      if (profileVis === "private" && !relation.isSelf) continue;
      const canSeeProfile = canViewSection(profileVis, relation);
      items.push({
        id: row.user.id,
        username: row.user.username,
        displayName: row.user.displayName,
        avatarUrl: row.user.avatarUrl,
        role: row.user.role,
        bio: canSeeProfile ? (row.privacy?.bio ?? null) : null,
        isFollowing: relation.isFollowing,
        isFollowedBy: relation.isFollowedBy,
        followPending: relation.followPending,
        isFriend: relation.isFriend,
        friendRequestPending: false,
        friendRequestDirection: null,
        isMuted: relation.isMuted,
      });
    }

    return c.json({ items, page, pageSize, hasMore }, 200);
  });

  const getProfileRoute = createRoute({
    method: "get",
    path: "/api/v1/community/profiles/{username}",
    tags: ["Community"],
    summary: "Fetch a community member profile honoring strict blocks and section privacy",
    request: {
      params: z.object({ username: z.string().min(1).max(64) }),
    },
    responses: {
      200: {
        description: "Community profile",
        content: { "application/json": { schema: communityProfileResponseSchema } },
      },
      404: {
        description: "Profile not found or blocked/private",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(getProfileRoute, async (c) => {
    const auth = getAuthContext(c);
    const { username } = c.req.valid("param");

    const [target] = await deps.db
      .select()
      .from(users)
      .where(
        and(sql`LOWER(${users.username}) = ${username.toLowerCase()}`, eq(users.isActive, true)),
      )
      .limit(1);

    if (!target) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Profile not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const [relation, privacy] = await Promise.all([
      getRelationContext(deps.db, auth.user.id, target.id),
      getPrivacySettings(deps.db, target.id),
    ]);

    if (relation.isBlocked || (!relation.isSelf && privacy.profileVisibility === "private")) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Profile not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const canSeeProfile = canViewSection(privacy.profileVisibility, relation);
    const canSeeLibrary = canSeeProfile && canViewSection(privacy.libraryVisibility, relation);
    const canSeeActivity = canSeeProfile && canViewSection(privacy.activityVisibility, relation);
    const canSeeReviews = canSeeProfile && canViewSection(privacy.reviewsVisibility, relation);
    const canSeeLists = canSeeProfile && canViewSection(privacy.listsVisibility, relation);

    const [
      followersRows,
      followingRows,
      friendsRows,
      reviewRows,
      featuredLibraryRows,
      libraryCountRow,
      recentActivityRows,
      watchesCountRow,
      publicCollectionsRows,
    ] = await Promise.all([
      deps.db
        .select({ id: userFollows.id })
        .from(userFollows)
        .where(and(eq(userFollows.followingId, target.id), eq(userFollows.status, "accepted"))),
      deps.db
        .select({ id: userFollows.id })
        .from(userFollows)
        .where(and(eq(userFollows.followerId, target.id), eq(userFollows.status, "accepted"))),
      getMutualFriendIds(deps.db, target.id),
      canSeeReviews
        ? deps.db
            .select({
              review: reviews,
              media: {
                id: mediaItems.id,
                mediaType: mediaItems.mediaType,
                title: mediaItems.title,
                posterUrl: mediaItems.posterUrl,
              },
            })
            .from(reviews)
            .innerJoin(mediaItems, eq(reviews.mediaItemId, mediaItems.id))
            .where(and(eq(reviews.userId, target.id), eq(reviews.isHidden, false)))
            .orderBy(desc(reviews.createdAt))
            .limit(12)
        : Promise.resolve([]),
      canSeeLibrary
        ? withSystemBypassRls(deps.db, async (tx) =>
            tx
              .select({
                entry: userMedia,
                media: {
                  id: mediaItems.id,
                  mediaType: mediaItems.mediaType,
                  title: mediaItems.title,
                  posterUrl: mediaItems.posterUrl,
                },
              })
              .from(userMedia)
              .innerJoin(mediaItems, eq(userMedia.mediaItemId, mediaItems.id))
              .where(eq(userMedia.userId, target.id))
              .orderBy(desc(userMedia.rating), desc(userMedia.updatedAt))
              .limit(8),
          )
        : Promise.resolve([]),
      canSeeLibrary
        ? withSystemBypassRls(deps.db, async (tx) =>
            tx
              .select({ value: sql<number>`count(*)::int` })
              .from(userMedia)
              .where(eq(userMedia.userId, target.id)),
          )
        : Promise.resolve([{ value: 0 }]),
      canSeeActivity
        ? withSystemBypassRls(deps.db, async (tx) =>
            tx
              .select({
                activity: mediaActivity,
                media: {
                  id: mediaItems.id,
                  mediaType: mediaItems.mediaType,
                  title: mediaItems.title,
                  posterUrl: mediaItems.posterUrl,
                },
              })
              .from(mediaActivity)
              .innerJoin(mediaItems, eq(mediaActivity.mediaItemId, mediaItems.id))
              .where(eq(mediaActivity.userId, target.id))
              .orderBy(desc(mediaActivity.watchedAt), desc(mediaActivity.createdAt))
              .limit(10),
          )
        : Promise.resolve([]),
      canSeeActivity
        ? withSystemBypassRls(deps.db, async (tx) =>
            tx
              .select({ value: sql<number>`count(*)::int` })
              .from(mediaActivity)
              .where(eq(mediaActivity.userId, target.id)),
          )
        : Promise.resolve([{ value: 0 }]),
      canSeeLists
        ? withSystemBypassRls(deps.db, async (tx) =>
            tx
              .select({
                id: collections.id,
                name: collections.name,
                description: collections.description,
                visibility: collections.visibility,
                updatedAt: collections.updatedAt,
                itemCount: sql<number>`(SELECT count(*)::int FROM collection_items WHERE collection_items.collection_id = ${collections.id})`,
              })
              .from(collections)
              .where(
                and(
                  eq(collections.userId, target.id),
                  relation.isSelf ? sql`true` : ne(collections.visibility, "private"),
                ),
              )
              .orderBy(desc(collections.updatedAt))
              .limit(8),
          )
        : Promise.resolve([]),
    ]);

    const visibleReviews = reviewRows.filter((row) =>
      canViewSection(normalizeVisibility(row.review.visibility), relation),
    );
    const visibleCollections = publicCollectionsRows.filter((col) =>
      canViewSection(normalizeVisibility(col.visibility), relation),
    );

    return c.json(
      {
        member: {
          id: target.id,
          username: target.username,
          displayName: target.displayName,
          avatarUrl: target.avatarUrl,
          role: target.role,
          bio: canSeeProfile ? privacy.bio : null,
          isFollowing: relation.isFollowing,
          isFollowedBy: relation.isFollowedBy,
          followPending: relation.followPending,
          isFriend: relation.isFriend,
          friendRequestPending: false,
          friendRequestDirection: null,
          isMuted: relation.isMuted,
        },
        stats: {
          followersCount: followersRows.length,
          followingCount: followingRows.length,
          friendsCount: friendsRows.size,
          reviewsCount: canSeeReviews ? visibleReviews.length : 0,
          libraryCount: Number(libraryCountRow[0]?.value ?? 0),
          watchesCount: Number(watchesCountRow[0]?.value ?? 0),
        },
        visibleSections: {
          library: canSeeLibrary,
          activity: canSeeActivity,
          reviews: canSeeReviews,
          lists: canSeeLists,
        },
        featuredLibrary: featuredLibraryRows.map((row) => ({
          id: row.entry.id,
          mediaItemId: row.media.id,
          mediaType: row.media.mediaType,
          title: row.media.title,
          posterUrl: row.media.posterUrl,
          status: row.entry.status,
          rating: row.entry.rating !== null ? Number(row.entry.rating) : null,
          updatedAt: row.entry.updatedAt.toISOString(),
        })),
        recentActivity: recentActivityRows.map((row) => ({
          id: row.activity.id,
          mediaItemId: row.media.id,
          mediaType: row.media.mediaType,
          title: row.media.title,
          posterUrl: row.media.posterUrl,
          watchedAt: row.activity.watchedAt ? row.activity.watchedAt.toISOString() : null,
          isRewatch: row.activity.isRewatch,
          // Personal watch notes are private and must never be exposed on community profiles
          notes: null,
        })),
        reviews: visibleReviews.map((row) => ({
          id: row.review.id,
          mediaItemId: row.media.id,
          mediaType: row.media.mediaType,
          title: row.media.title,
          posterUrl: row.media.posterUrl,
          rating: row.review.rating !== null ? Number(row.review.rating) : null,
          body: row.review.body,
          containsSpoilers: row.review.containsSpoilers,
          createdAt: row.review.createdAt.toISOString(),
        })),
        collections: visibleCollections.map((col) => ({
          id: col.id,
          name: col.name,
          description: col.description,
          visibility: col.visibility,
          itemCount: Number(col.itemCount ?? 0),
          updatedAt: col.updatedAt.toISOString(),
        })),
      },
      200,
    );
  });

  // â”€â”€ Follow / Friend / Block / Mute (PD-018, PD-030, PD-031) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  app.post("/api/v1/community/users/:userId/follow", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    if (targetId === auth.user.id) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Cannot follow yourself" } },
        400,
      );
    }
    if (!(await ensureUserExists(deps.db, targetId))) {
      return c.json({ error: { code: "NOT_FOUND", message: "User not found" } }, 404);
    }
    if (await isBlockedBetween(deps.db, auth.user.id, targetId)) {
      return c.json({ error: { code: "FORBIDDEN", message: "Action blocked between users" } }, 403);
    }
    const privacy = await getPrivacySettings(deps.db, targetId);
    if (privacy.profileVisibility === "private") {
      return c.json(
        { error: { code: "FORBIDDEN", message: "This user's profile is private" } },
        403,
      );
    }
    const status = privacy.requireFollowApproval ? "pending" : "accepted";
    const [row] = await deps.db
      .insert(userFollows)
      .values({ followerId: auth.user.id, followingId: targetId, status })
      .onConflictDoUpdate({
        target: [userFollows.followerId, userFollows.followingId],
        set: {
          status: sql`CASE WHEN ${userFollows.status} = 'accepted' THEN 'accepted' ELSE ${status} END`,
        },
      })
      .returning();
    const finalStatus = row?.status ?? status;
    let isFriend = false;
    if (finalStatus === "accepted") {
      const [reverse] = await deps.db
        .select({ id: userFollows.id })
        .from(userFollows)
        .where(
          and(
            eq(userFollows.followerId, targetId),
            eq(userFollows.followingId, auth.user.id),
            eq(userFollows.status, "accepted"),
          ),
        )
        .limit(1);
      isFriend = Boolean(reverse);
    }
    void createUserNotification(deps.db, {
      userId: targetId,
      actorId: auth.user.id,
      type: finalStatus === "pending" ? "follow_request" : isFriend ? "friend_accepted" : "follow",
      targetType: "user",
      targetId: auth.user.id,
      titleParams: { actor: `@${auth.user.username}` },
      linkPath:
        finalStatus === "pending" ? "/community" : `/u/${encodeURIComponent(auth.user.username)}`,
    });
    return c.json({ id: row?.id, status: finalStatus, isFriend }, 200);
  });

  app.delete("/api/v1/community/users/:userId/follow", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    await deps.db
      .delete(userFollows)
      .where(and(eq(userFollows.followerId, auth.user.id), eq(userFollows.followingId, targetId)));
    return c.body(null, 204);
  });

  app.post("/api/v1/community/follows/:followId/accept", async (c) => {
    const auth = getAuthContext(c);
    const followId = c.req.param("followId");
    const updated = await deps.db
      .update(userFollows)
      .set({ status: "accepted" })
      .where(and(eq(userFollows.id, followId), eq(userFollows.followingId, auth.user.id)))
      .returning({ id: userFollows.id, followerId: userFollows.followerId });
    if (updated.length === 0) {
      return c.json({ error: { code: "NOT_FOUND", message: "Follow request not found" } }, 404);
    }
    let isFriend = false;
    if (updated[0]?.followerId) {
      const [reverse] = await deps.db
        .select({ id: userFollows.id })
        .from(userFollows)
        .where(
          and(
            eq(userFollows.followerId, auth.user.id),
            eq(userFollows.followingId, updated[0].followerId),
            eq(userFollows.status, "accepted"),
          ),
        )
        .limit(1);
      isFriend = Boolean(reverse);
      void createUserNotification(deps.db, {
        userId: updated[0].followerId,
        actorId: auth.user.id,
        type: isFriend ? "friend_accepted" : "follow_accepted",
        targetType: "user",
        targetId: auth.user.id,
        titleParams: { actor: `@${auth.user.username}` },
        linkPath: `/u/${encodeURIComponent(auth.user.username)}`,
      });
    }
    return c.json({ status: "accepted", isFriend }, 200);
  });

  app.delete("/api/v1/community/follows/:followId", async (c) => {
    const auth = getAuthContext(c);
    const followId = c.req.param("followId");
    const deleted = await deps.db
      .delete(userFollows)
      .where(
        and(
          eq(userFollows.id, followId),
          or(eq(userFollows.followingId, auth.user.id), eq(userFollows.followerId, auth.user.id)),
        ),
      )
      .returning({ id: userFollows.id });
    if (deleted.length === 0) {
      return c.json({ error: { code: "NOT_FOUND", message: "Follow request not found" } }, 404);
    }
    return c.body(null, 204);
  });

  app.delete("/api/v1/community/followers/:followerId", async (c) => {
    const auth = getAuthContext(c);
    const followerId = c.req.param("followerId");
    await deps.db
      .delete(userFollows)
      .where(
        and(eq(userFollows.followerId, followerId), eq(userFollows.followingId, auth.user.id)),
      );
    return c.body(null, 204);
  });

  app.get("/api/v1/community/profiles/:username/:relationList", async (c) => {
    const auth = getAuthContext(c);
    const username = c.req.param("username");
    const relationList = c.req.param("relationList");
    if (
      relationList !== "followers" &&
      relationList !== "following" &&
      relationList !== "friends"
    ) {
      return c.json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    }
    const page = Math.max(1, Number.parseInt(c.req.query("page") ?? "1", 10) || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number.parseInt(c.req.query("pageSize") ?? "50", 10) || 50),
    );
    const offset = (page - 1) * pageSize;

    const [target] = await deps.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(sql`LOWER(${users.username}) = ${username.toLowerCase()}`, eq(users.isActive, true)),
      )
      .limit(1);
    if (!target) {
      return c.json({ error: { code: "NOT_FOUND", message: "Profile not found" } }, 404);
    }

    const [viewerRel, targetPrivacy, blocked] = await Promise.all([
      getRelationContext(deps.db, auth.user.id, target.id),
      getPrivacySettings(deps.db, target.id),
      getBlockedUserIds(deps.db, auth.user.id),
    ]);
    if (viewerRel.isBlocked || !canViewSection(targetPrivacy.profileVisibility, viewerRel)) {
      return c.json({ error: { code: "NOT_FOUND", message: "Profile not found" } }, 404);
    }

    let userIds: string[] = [];
    if (relationList === "followers") {
      const rows = await deps.db
        .select({ uid: userFollows.followerId })
        .from(userFollows)
        .where(and(eq(userFollows.followingId, target.id), eq(userFollows.status, "accepted")));
      userIds = rows.map((r) => r.uid);
    } else if (relationList === "following") {
      const rows = await deps.db
        .select({ uid: userFollows.followingId })
        .from(userFollows)
        .where(and(eq(userFollows.followerId, target.id), eq(userFollows.status, "accepted")));
      userIds = rows.map((r) => r.uid);
    } else {
      const mutualIds = await getMutualFriendIds(deps.db, target.id);
      userIds = Array.from(mutualIds);
    }

    const filteredIds = userIds.filter((uid) => !blocked.has(uid));
    const slicedIds = filteredIds.slice(offset, offset + pageSize + 1);
    const hasMore = slicedIds.length > pageSize;
    const pageIds = hasMore ? slicedIds.slice(0, pageSize) : slicedIds;

    if (pageIds.length === 0) {
      return c.json({ items: [], page, pageSize, hasMore: false }, 200);
    }

    const [memberRows, batchCtx] = await Promise.all([
      deps.db
        .select({ user: users, privacy: userPrivacySettings })
        .from(users)
        .leftJoin(userPrivacySettings, eq(users.id, userPrivacySettings.userId))
        .where(and(inArray(users.id, pageIds), eq(users.isActive, true))),
      batchRelationAndPrivacy(deps.db, auth.user.id, pageIds),
    ]);

    const items = memberRows.map((row) => {
      const rel = batchCtx.getRelation(row.user.id);
      const profileVis = normalizeVisibility(row.privacy?.profileVisibility ?? "community");
      const canSeeBio = canViewSection(profileVis, rel);
      return {
        id: row.user.id,
        username: row.user.username,
        displayName: row.user.displayName,
        avatarUrl: row.user.avatarUrl,
        role: row.user.role,
        bio: canSeeBio ? (row.privacy?.bio ?? null) : null,
        isFollowing: rel.isFollowing,
        isFollowedBy: rel.isFollowedBy,
        followPending: rel.followPending,
        isFriend: rel.isFriend,
        friendRequestPending: false,
        friendRequestDirection: null,
        isMuted: rel.isMuted,
      };
    });

    return c.json({ items, page, pageSize, hasMore }, 200);
  });

  app.post("/api/v1/community/users/:userId/block", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    if (targetId === auth.user.id) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: "Cannot block yourself" } }, 400);
    }
    if (!(await ensureUserExists(deps.db, targetId))) {
      return c.json({ error: { code: "NOT_FOUND", message: "User not found" } }, 404);
    }
    await withSystemBypassRls(deps.db, async (tx) => {
      await tx
        .insert(userBlocks)
        .values({ blockerId: auth.user.id, blockedId: targetId })
        .onConflictDoNothing();
      // Strict reciprocal block: sever follows, friendships, and shared list collaborations
      await tx
        .delete(userFollows)
        .where(
          or(
            and(eq(userFollows.followerId, auth.user.id), eq(userFollows.followingId, targetId)),
            and(eq(userFollows.followerId, targetId), eq(userFollows.followingId, auth.user.id)),
          ),
        );
      await tx
        .delete(userFriendships)
        .where(
          or(
            and(
              eq(userFriendships.requesterId, auth.user.id),
              eq(userFriendships.addresseeId, targetId),
            ),
            and(
              eq(userFriendships.requesterId, targetId),
              eq(userFriendships.addresseeId, auth.user.id),
            ),
          ),
        );
      const ownedByEither = await tx
        .select({ id: collections.id, userId: collections.userId })
        .from(collections)
        .where(or(eq(collections.userId, auth.user.id), eq(collections.userId, targetId)));
      const blockerCollectionIds = ownedByEither
        .filter((c) => c.userId === auth.user.id)
        .map((c) => c.id);
      const targetCollectionIds = ownedByEither
        .filter((c) => c.userId === targetId)
        .map((c) => c.id);
      if (blockerCollectionIds.length > 0) {
        await tx
          .delete(collectionCollaborators)
          .where(
            and(
              inArray(collectionCollaborators.collectionId, blockerCollectionIds),
              eq(collectionCollaborators.userId, targetId),
            ),
          );
      }
      if (targetCollectionIds.length > 0) {
        await tx
          .delete(collectionCollaborators)
          .where(
            and(
              inArray(collectionCollaborators.collectionId, targetCollectionIds),
              eq(collectionCollaborators.userId, auth.user.id),
            ),
          );
      }
    });
    return c.json({ blocked: true }, 200);
  });

  app.delete("/api/v1/community/users/:userId/block", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    await deps.db
      .delete(userBlocks)
      .where(and(eq(userBlocks.blockerId, auth.user.id), eq(userBlocks.blockedId, targetId)));
    return c.body(null, 204);
  });

  app.post("/api/v1/community/users/:userId/mute", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    if (targetId === auth.user.id) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: "Cannot mute yourself" } }, 400);
    }
    if (!(await ensureUserExists(deps.db, targetId))) {
      return c.json({ error: { code: "NOT_FOUND", message: "User not found" } }, 404);
    }
    await withUserContext(deps.db, auth.user.id, async (tx) => {
      await tx
        .insert(userMutes)
        .values({ muterId: auth.user.id, mutedId: targetId })
        .onConflictDoNothing();
    });
    return c.json({ muted: true }, 200);
  });

  app.delete("/api/v1/community/users/:userId/mute", async (c) => {
    const auth = getAuthContext(c);
    const targetId = c.req.param("userId");
    await withUserContext(deps.db, auth.user.id, async (tx) => {
      await tx
        .delete(userMutes)
        .where(and(eq(userMutes.muterId, auth.user.id), eq(userMutes.mutedId, targetId)));
    });
    return c.body(null, 204);
  });

  app.get("/api/v1/community/requests", async (c) => {
    const auth = getAuthContext(c);
    const followRows = await deps.db
      .select({
        id: userFollows.id,
        userId: users.id,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        createdAt: userFollows.createdAt,
      })
      .from(userFollows)
      .innerJoin(users, eq(users.id, userFollows.followerId))
      .where(and(eq(userFollows.followingId, auth.user.id), eq(userFollows.status, "pending")))
      .orderBy(desc(userFollows.createdAt));

    return c.json(
      {
        followRequests: followRows.map((r) => ({
          id: r.id,
          userId: r.userId,
          username: r.username,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          createdAt: r.createdAt.toISOString(),
        })),
        friendRequests: [],
      },
      200,
    );
  });

  app.get("/api/v1/community/safety", async (c) => {
    const auth = getAuthContext(c);
    const [mutedRows, blockedRows] = await Promise.all([
      withUserContext(deps.db, auth.user.id, async (tx) =>
        tx
          .select({
            id: users.id,
            username: users.username,
            displayName: users.displayName,
            avatarUrl: users.avatarUrl,
            createdAt: userMutes.createdAt,
          })
          .from(userMutes)
          .innerJoin(users, eq(users.id, userMutes.mutedId))
          .where(eq(userMutes.muterId, auth.user.id))
          .orderBy(desc(userMutes.createdAt)),
      ),
      deps.db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          createdAt: userBlocks.createdAt,
        })
        .from(userBlocks)
        .innerJoin(users, eq(users.id, userBlocks.blockedId))
        .where(eq(userBlocks.blockerId, auth.user.id))
        .orderBy(desc(userBlocks.createdAt)),
    ]);

    return c.json(
      {
        mutedUsers: mutedRows.map((r) => ({
          id: r.id,
          username: r.username,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          createdAt: r.createdAt.toISOString(),
        })),
        blockedUsers: blockedRows.map((r) => ({
          id: r.id,
          username: r.username,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      200,
    );
  });

  // â”€â”€ Reviews, Comments, Reactions (PD-033, PD-034) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const listReviewsRoute = createRoute({
    method: "get",
    path: "/api/v1/community/reviews",
    tags: ["Community"],
    summary: "List visible community reviews (optionally filtered by mediaItemId)",
    request: {
      query: z.object({
        mediaItemId: z.string().uuid().optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(50),
      }),
    },
    responses: {
      200: {
        description: "Visible reviews",
        content: {
          "application/json": {
            schema: z.object({
              items: z.array(reviewItemSchema),
              page: z.number().int().min(1).optional(),
              pageSize: z.number().int().min(1).optional(),
              hasMore: z.boolean().optional(),
            }),
          },
        },
      },
    },
  });

  app.openapi(listReviewsRoute, async (c) => {
    const auth = getAuthContext(c);
    const { mediaItemId, page, pageSize } = c.req.valid("query");
    const blocked = await getBlockedUserIds(deps.db, auth.user.id);
    const offset = (page - 1) * pageSize;

    const rows = await deps.db
      .select({
        review: reviews,
        author: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
        },
        media: {
          id: mediaItems.id,
          mediaType: mediaItems.mediaType,
          title: mediaItems.title,
          posterUrl: mediaItems.posterUrl,
        },
      })
      .from(reviews)
      .innerJoin(users, eq(reviews.userId, users.id))
      .innerJoin(mediaItems, eq(reviews.mediaItemId, mediaItems.id))
      .where(
        and(
          eq(reviews.isHidden, false),
          eq(users.isActive, true),
          ...(mediaItemId ? [eq(reviews.mediaItemId, mediaItemId)] : []),
        ),
      )
      .orderBy(desc(reviews.updatedAt))
      .limit(pageSize + 1)
      .offset(offset);

    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;
    const nonBlockedRows = pageRows.filter((row) => !blocked.has(row.review.userId));
    const batchCtx = await batchRelationAndPrivacy(
      deps.db,
      auth.user.id,
      nonBlockedRows.map((r) => r.review.userId),
    );

    const visibleRows = [];
    for (const row of nonBlockedRows) {
      if (row.review.userId !== auth.user.id) {
        const relation = batchCtx.getRelation(row.review.userId);
        const authorPrivacy = batchCtx.getPrivacy(row.review.userId);
        if (
          !canViewSection(authorPrivacy.reviewsVisibility, relation) ||
          !canViewSection(normalizeVisibility(row.review.visibility), relation)
        ) {
          continue;
        }
      }
      visibleRows.push(row);
    }

    const reviewIds = visibleRows.map((r) => r.review.id);
    const [reactionRows, commentRows] =
      reviewIds.length > 0
        ? await Promise.all([
            deps.db
              .select()
              .from(socialReactions)
              .where(
                and(
                  eq(socialReactions.targetType, "review"),
                  inArray(socialReactions.targetId, reviewIds),
                ),
              ),
            deps.db
              .select({ targetId: socialComments.targetId })
              .from(socialComments)
              .where(
                and(
                  eq(socialComments.targetType, "review"),
                  eq(socialComments.isHidden, false),
                  inArray(socialComments.targetId, reviewIds),
                ),
              ),
          ])
        : [[], []];

    const items = visibleRows.map((row) => {
      const counts: Record<string, number> = {};
      const mine: ReactionType[] = [];
      for (const r of reactionRows) {
        if (r.targetId !== row.review.id || blocked.has(r.userId)) continue;
        counts[r.reaction] = (counts[r.reaction] ?? 0) + 1;
        if (r.userId === auth.user.id) mine.push(r.reaction as ReactionType);
      }
      const commentCount = commentRows.filter((cm) => cm.targetId === row.review.id).length;

      return {
        id: row.review.id,
        userId: row.review.userId,
        author: row.author,
        mediaItem: row.media,
        rating: row.review.rating !== null ? Number(row.review.rating) : null,
        body: row.review.body,
        containsSpoilers: row.review.containsSpoilers,
        visibility: normalizeVisibility(row.review.visibility),
        reactions: counts,
        myReactions: mine,
        commentCount,
        createdAt: row.review.createdAt.toISOString(),
        updatedAt: row.review.updatedAt.toISOString(),
      };
    });

    return c.json({ items, page, pageSize, hasMore }, 200);
  });

  const upsertReviewRoute = createRoute({
    method: "post",
    path: "/api/v1/community/reviews",
    tags: ["Community"],
    summary: "Create or update a rating and/or optional review (PD-033)",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: upsertReviewSchema } },
      },
    },
    responses: {
      200: {
        description: "Saved review",
        content: { "application/json": { schema: z.object({ id: z.string().uuid() }) } },
      },
      400: {
        description: "Rating or body required",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Media item not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(upsertReviewRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");
    if (body.rating === undefined && !body.body) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR" as const,
            message: "Provide at least a rating or review text",
            requestId: c.get("requestId"),
          },
        },
        400,
      );
    }

    const [mediaExists] = await deps.db
      .select({ id: mediaItems.id })
      .from(mediaItems)
      .where(eq(mediaItems.id, body.mediaItemId))
      .limit(1);
    if (!mediaExists) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Media item not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const [saved] = await deps.db
      .insert(reviews)
      .values({
        userId: auth.user.id,
        mediaItemId: body.mediaItemId,
        rating: body.rating !== undefined && body.rating !== null ? body.rating.toFixed(1) : null,
        body: body.body ?? null,
        containsSpoilers: body.containsSpoilers,
        visibility: body.visibility,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [reviews.userId, reviews.mediaItemId],
        set: {
          rating: body.rating !== undefined && body.rating !== null ? body.rating.toFixed(1) : null,
          body: body.body ?? null,
          containsSpoilers: body.containsSpoilers,
          visibility: body.visibility,
          updatedAt: new Date(),
        },
      })
      .returning({ id: reviews.id });

    return c.json({ id: saved?.id ?? crypto.randomUUID() }, 200);
  });

  const patchReviewSchema = z
    .object({
      rating: z.number().min(0).max(10).nullable().optional(),
      body: z.string().trim().max(4000).nullable().optional(),
      containsSpoilers: z.boolean().optional(),
      visibility: z.enum(["private", "friends", "followers", "community"]).optional(),
    })
    .strict();

  app.patch("/api/v1/community/reviews/:reviewId", async (c) => {
    const auth = getAuthContext(c);
    const reviewId = c.req.param("reviewId");
    if (!z.string().uuid().safeParse(reviewId).success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid review ID",
            requestId: c.get("requestId"),
          },
        },
        400,
      );
    }

    const parsed = patchReviewSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid review update payload",
            requestId: c.get("requestId"),
          },
        },
        400,
      );
    }

    const patch = parsed.data;
    const updateSet: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.rating !== undefined) {
      updateSet.rating = patch.rating !== null ? patch.rating.toFixed(1) : null;
    }
    if (patch.body !== undefined) {
      updateSet.body = patch.body;
    }
    if (patch.containsSpoilers !== undefined) {
      updateSet.containsSpoilers = patch.containsSpoilers;
    }
    if (patch.visibility !== undefined) {
      updateSet.visibility = patch.visibility;
    }

    const [updated] = await deps.db
      .update(reviews)
      .set(updateSet)
      .where(and(eq(reviews.id, reviewId), eq(reviews.userId, auth.user.id)))
      .returning({
        id: reviews.id,
        rating: reviews.rating,
        body: reviews.body,
        containsSpoilers: reviews.containsSpoilers,
        visibility: reviews.visibility,
        updatedAt: reviews.updatedAt,
      });

    if (!updated) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND",
            message: "Review not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    return c.json(
      {
        id: updated.id,
        rating: updated.rating !== null ? Number(updated.rating) : null,
        body: updated.body,
        containsSpoilers: updated.containsSpoilers,
        visibility: updated.visibility,
        updatedAt: updated.updatedAt.toISOString(),
      },
      200,
    );
  });

  app.delete("/api/v1/community/reviews/:reviewId", async (c) => {
    const auth = getAuthContext(c);
    const reviewId = c.req.param("reviewId");
    const deleted = await deps.db
      .delete(reviews)
      .where(and(eq(reviews.id, reviewId), eq(reviews.userId, auth.user.id)))
      .returning({ id: reviews.id });
    if (deleted.length === 0) {
      return c.json({ error: { code: "NOT_FOUND", message: "Review not found" } }, 404);
    }
    return c.body(null, 204);
  });

  const listCommentsRoute = createRoute({
    method: "get",
    path: "/api/v1/community/comments",
    tags: ["Community"],
    summary: "List visible comments on a review, shared collection, or poll",
    request: {
      query: z.object({
        targetType: z.enum(["review", "collection", "poll"]),
        targetId: z.string().uuid(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(50),
      }),
    },
    responses: {
      200: {
        description: "Comments",
        content: {
          "application/json": {
            schema: z.object({
              items: z.array(socialCommentSchema),
              page: z.number().int().min(1).optional(),
              pageSize: z.number().int().min(1).optional(),
              hasMore: z.boolean().optional(),
            }),
          },
        },
      },
      404: {
        description: "Target not found or not visible",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(listCommentsRoute, async (c) => {
    const auth = getAuthContext(c);
    const { targetType, targetId, page, pageSize } = c.req.valid("query");
    const visible = await isCommunityTargetVisible(deps.db, auth.user.id, targetType, targetId);
    if (!visible) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Target not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }
    const blocked = await getBlockedUserIds(deps.db, auth.user.id);
    const offset = (page - 1) * pageSize;

    const rows = await deps.db
      .select({
        comment: socialComments,
        author: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
        },
      })
      .from(socialComments)
      .innerJoin(users, eq(socialComments.userId, users.id))
      .where(
        and(
          eq(socialComments.targetType, targetType),
          eq(socialComments.targetId, targetId),
          eq(socialComments.isHidden, false),
        ),
      )
      .orderBy(asc(socialComments.createdAt))
      .limit(pageSize + 1)
      .offset(offset);

    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;

    return c.json(
      {
        items: pageRows
          .filter((r) => !blocked.has(r.comment.userId))
          .map((r) => ({
            id: r.comment.id,
            targetType,
            targetId: r.comment.targetId,
            author: r.author,
            body: r.comment.body,
            createdAt: r.comment.createdAt.toISOString(),
          })),
        page,
        pageSize,
        hasMore,
      },
      200,
    );
  });

  const createCommentRoute = createRoute({
    method: "post",
    path: "/api/v1/community/comments",
    tags: ["Community"],
    summary: "Post a comment on a review, shared collection, or poll",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: createCommentSchema } },
      },
    },
    responses: {
      201: {
        description: "Created comment",
        content: { "application/json": { schema: socialCommentSchema } },
      },
      404: {
        description: "Target not found or not visible",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(createCommentRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");

    const visible = await isCommunityTargetVisible(
      deps.db,
      auth.user.id,
      body.targetType,
      body.targetId,
    );
    if (!visible) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Target not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const [created] = await deps.db
      .insert(socialComments)
      .values({
        userId: auth.user.id,
        targetType: body.targetType,
        targetId: body.targetId,
        body: body.body,
      })
      .returning();

    if (!created) throw new Error("Failed to create comment");

    if (body.targetType === "review") {
      const [reviewOwner] = await deps.db
        .select({ userId: reviews.userId })
        .from(reviews)
        .where(eq(reviews.id, body.targetId))
        .limit(1);
      if (reviewOwner) {
        void createUserNotification(deps.db, {
          userId: reviewOwner.userId,
          actorId: auth.user.id,
          type: "review_comment",
          targetType: "review",
          targetId: body.targetId,
          titleParams: { actor: `@${auth.user.username}` },
          body: body.body.slice(0, 140),
          linkPath: "/community",
        });
      }
    }

    return c.json(
      {
        id: created.id,
        targetType: body.targetType,
        targetId: created.targetId,
        author: {
          id: auth.user.id,
          username: auth.user.username,
          displayName: auth.user.displayName,
          avatarUrl: auth.user.avatarUrl,
        },
        body: created.body,
        createdAt: created.createdAt.toISOString(),
      },
      201,
    );
  });

  app.patch("/api/v1/community/comments/:commentId", async (c) => {
    const auth = getAuthContext(c);
    const commentId = c.req.param("commentId");
    const raw = (await c.req.json().catch(() => ({}))) as { body?: string };
    const nextBody = raw.body?.trim() ?? "";
    if (!nextBody || nextBody.length > 2000) {
      return c.json(
        { error: { code: "VALIDATION_ERROR", message: "Comment body must be 1-2000 characters" } },
        400,
      );
    }
    const [updated] = await deps.db
      .update(socialComments)
      .set({ body: nextBody })
      .where(and(eq(socialComments.id, commentId), eq(socialComments.userId, auth.user.id)))
      .returning({ id: socialComments.id, body: socialComments.body });
    if (!updated) {
      return c.json({ error: { code: "NOT_FOUND", message: "Comment not found" } }, 404);
    }
    return c.json(updated, 200);
  });

  app.delete("/api/v1/community/comments/:commentId", async (c) => {
    const auth = getAuthContext(c);
    const commentId = c.req.param("commentId");
    const deleted = await deps.db
      .delete(socialComments)
      .where(and(eq(socialComments.id, commentId), eq(socialComments.userId, auth.user.id)))
      .returning({ id: socialComments.id });
    if (deleted.length === 0) {
      return c.json({ error: { code: "NOT_FOUND", message: "Comment not found" } }, 404);
    }
    return c.body(null, 204);
  });

  const toggleReactionRoute = createRoute({
    method: "post",
    path: "/api/v1/community/reactions/toggle",
    tags: ["Community"],
    summary: "Toggle a bounded reaction (like, love, laugh, wow, fire â€” PD-034)",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: toggleReactionSchema } },
      },
    },
    responses: {
      200: {
        description: "Updated toggle state",
        content: { "application/json": { schema: z.object({ active: z.boolean() }) } },
      },
      404: {
        description: "Target not found or not visible",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(toggleReactionRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");
    const visible = await isCommunityTargetVisible(
      deps.db,
      auth.user.id,
      body.targetType,
      body.targetId,
    );
    if (!visible) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Target not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }
    const existing = await deps.db
      .select({ id: socialReactions.id })
      .from(socialReactions)
      .where(
        and(
          eq(socialReactions.userId, auth.user.id),
          eq(socialReactions.targetType, body.targetType),
          eq(socialReactions.targetId, body.targetId),
          eq(socialReactions.reaction, body.reaction),
        ),
      )
      .limit(1);

    if (existing[0]) {
      await deps.db.delete(socialReactions).where(eq(socialReactions.id, existing[0].id));
      return c.json({ active: false }, 200);
    }

    await deps.db.insert(socialReactions).values({
      userId: auth.user.id,
      targetType: body.targetType,
      targetId: body.targetId,
      reaction: body.reaction,
    });
    if (body.targetType === "review") {
      const [reviewOwner] = await deps.db
        .select({ userId: reviews.userId })
        .from(reviews)
        .where(eq(reviews.id, body.targetId))
        .limit(1);
      if (reviewOwner) {
        void createUserNotification(deps.db, {
          userId: reviewOwner.userId,
          actorId: auth.user.id,
          type: "review_reaction",
          targetType: "review",
          targetId: body.targetId,
          titleParams: { actor: `@${auth.user.username}` },
          linkPath: "/community",
        });
      }
    }
    return c.json({ active: true }, 200);
  });

  // â”€â”€ Community Feed (PD-019, PD-032) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const feedRoute = createRoute({
    method: "get",
    path: "/api/v1/community/feed",
    tags: ["Community"],
    summary: "Community feed supporting chronological mode and local explainable ranking (PD-032)",
    request: {
      query: z.object({
        mode: z.enum(["chronological", "ranked"]).default("chronological"),
        scope: communityFeedScopeSchema.default("discover"),
        kind: communityFeedKindFilterSchema.default("all"),
        limit: z.coerce.number().int().min(1).max(100).default(40),
        offset: z.coerce.number().int().min(0).max(500).default(0),
      }),
    },
    responses: {
      200: {
        description: "Community feed",
        content: { "application/json": { schema: communityFeedResponseSchema } },
      },
    },
  });

  app.openapi(feedRoute, async (c) => {
    const auth = getAuthContext(c);
    const { mode, scope, kind, limit, offset } = c.req.valid("query");

    const [blocked, muted, followingRows, friendSet] = await Promise.all([
      getBlockedUserIds(deps.db, auth.user.id),
      getMutedUserIds(deps.db, auth.user.id),
      deps.db
        .select({ followingId: userFollows.followingId })
        .from(userFollows)
        .where(and(eq(userFollows.followerId, auth.user.id), eq(userFollows.status, "accepted"))),
      getMutualFriendIds(deps.db, auth.user.id),
    ]);

    const followingSet = new Set(followingRows.map((r) => r.followingId));

    const canIncludeAuthor = (authorId: string) => {
      if (blocked.has(authorId) || muted.has(authorId)) return false;
      if (scope === "friends") {
        return authorId === auth.user.id || friendSet.has(authorId);
      }
      if (scope === "following") {
        return authorId === auth.user.id || followingSet.has(authorId) || friendSet.has(authorId);
      }
      return true;
    };

    const scopedAuthorIds =
      scope === "friends"
        ? Array.from(new Set([auth.user.id, ...friendSet])).filter(
            (uid) => !blocked.has(uid) && !muted.has(uid),
          )
        : scope === "following"
          ? Array.from(new Set([auth.user.id, ...followingSet, ...friendSet])).filter(
              (uid) => !blocked.has(uid) && !muted.has(uid),
            )
          : null;

    const perSourceLimit = Math.min(80, Math.max(30, offset + limit + 10));
    const feedItems: Array<CommunityFeedItem & { _score: number }> = [];
    const recentActivityPairs = new Map<string, number>();

    // 1. Reviews (filter by allowed authors in SQL before limit when scoped, #223)
    if (kind === "all" || kind === "review") {
      const reviewRows =
        scopedAuthorIds && scopedAuthorIds.length === 0
          ? []
          : await deps.db
              .select({
                review: reviews,
                author: {
                  id: users.id,
                  username: users.username,
                  displayName: users.displayName,
                  avatarUrl: users.avatarUrl,
                },
                media: {
                  id: mediaItems.id,
                  mediaType: mediaItems.mediaType,
                  title: mediaItems.title,
                  posterUrl: mediaItems.posterUrl,
                },
              })
              .from(reviews)
              .innerJoin(users, eq(reviews.userId, users.id))
              .innerJoin(mediaItems, eq(reviews.mediaItemId, mediaItems.id))
              .where(
                and(
                  eq(reviews.isHidden, false),
                  eq(users.isActive, true),
                  ...(scopedAuthorIds ? [inArray(reviews.userId, scopedAuthorIds)] : []),
                ),
              )
              .orderBy(desc(reviews.createdAt))
              .limit(perSourceLimit);

      const reviewAuthorBatch = await batchRelationAndPrivacy(
        deps.db,
        auth.user.id,
        reviewRows.filter((r) => canIncludeAuthor(r.review.userId)).map((r) => r.review.userId),
      );

      for (const row of reviewRows) {
        if (!canIncludeAuthor(row.review.userId)) continue;
        if (row.review.userId !== auth.user.id) {
          const rel = reviewAuthorBatch.getRelation(row.review.userId);
          const priv = reviewAuthorBatch.getPrivacy(row.review.userId);
          if (
            !canViewSection(priv.reviewsVisibility, rel) ||
            !canViewSection(normalizeVisibility(row.review.visibility), rel)
          ) {
            continue;
          }
        }

        const pairKey = `${row.review.userId}:${row.review.mediaItemId}`;
        recentActivityPairs.set(pairKey, row.review.createdAt.getTime());

        const isFriend = friendSet.has(row.review.userId);
        const hoursOld = Math.max(1, (Date.now() - row.review.createdAt.getTime()) / 3_600_000);
        const score =
          (isFriend ? 30 : followingSet.has(row.review.userId) ? 15 : 5) + 100 / hoursOld;
        feedItems.push({
          id: `review:${row.review.id}`,
          kind: "review",
          actionType: "reviewed",
          createdAt: row.review.createdAt.toISOString(),
          rankReason:
            mode === "ranked"
              ? isFriend
                ? "Recent review from a friend"
                : followingSet.has(row.review.userId)
                  ? "Recent review from someone you follow"
                  : "Recent community review"
              : null,
          author: row.author,
          title: `Reviewed ${row.media.title}`,
          summary: row.review.body,
          mediaItem: row.media,
          episode: null,
          rating: row.review.rating !== null ? Number(row.review.rating) : null,
          containsSpoilers: row.review.containsSpoilers,
          collectionItemCount: null,
          targetId: row.review.id,
          reactionCount: 0,
          commentCount: 0,
          myReactions: [],
          _score: score,
        });
      }
    }

    // 2. Watch activities (#310 & #311): query media_activity directly and apply per-user privacy/autoPublishActivity
    if (kind === "all" || kind === "activity") {
      const actRows =
        scopedAuthorIds && scopedAuthorIds.length === 0
          ? []
          : await withSystemBypassRls(deps.db, async (tx) =>
              tx
                .select({
                  activity: mediaActivity,
                  author: {
                    id: users.id,
                    username: users.username,
                    displayName: users.displayName,
                    avatarUrl: users.avatarUrl,
                  },
                  media: {
                    id: mediaItems.id,
                    mediaType: mediaItems.mediaType,
                    title: mediaItems.title,
                    posterUrl: mediaItems.posterUrl,
                  },
                  episode: {
                    seasonNumber: tvEpisodes.seasonNumber,
                    episodeNumber: tvEpisodes.episodeNumber,
                    name: tvEpisodes.name,
                  },
                })
                .from(mediaActivity)
                .innerJoin(users, eq(mediaActivity.userId, users.id))
                .innerJoin(mediaItems, eq(mediaActivity.mediaItemId, mediaItems.id))
                .leftJoin(tvEpisodes, eq(mediaActivity.tvEpisodeId, tvEpisodes.id))
                .where(
                  and(
                    eq(users.isActive, true),
                    ...(scopedAuthorIds ? [inArray(mediaActivity.userId, scopedAuthorIds)] : []),
                  ),
                )
                .orderBy(
                  desc(sql`COALESCE(${mediaActivity.watchedAt}, ${mediaActivity.createdAt})`),
                )
                .limit(perSourceLimit),
            );

      const actBatch = await batchRelationAndPrivacy(
        deps.db,
        auth.user.id,
        actRows.filter((r) => canIncludeAuthor(r.activity.userId)).map((r) => r.activity.userId),
      );

      for (const row of actRows) {
        if (!canIncludeAuthor(row.activity.userId)) continue;
        const priv = actBatch.getPrivacy(row.activity.userId);
        const rel = actBatch.getRelation(row.activity.userId);
        if (!priv.autoPublishActivity) continue;
        if (row.activity.userId !== auth.user.id && !canViewSection(priv.activityVisibility, rel)) {
          continue;
        }
        const activityTime = row.activity.watchedAt ?? row.activity.createdAt;
        const pairKey = `${row.activity.userId}:${row.activity.mediaItemId}`;
        const prevPairTime = recentActivityPairs.get(pairKey);
        if (!prevPairTime || activityTime.getTime() > prevPairTime) {
          recentActivityPairs.set(pairKey, activityTime.getTime());
        }

        const episodeInfo =
          row.episode && row.episode.seasonNumber !== null && row.episode.episodeNumber !== null
            ? {
                seasonNumber: row.episode.seasonNumber,
                episodeNumber: row.episode.episodeNumber,
                name: row.episode.name ?? null,
              }
            : null;
        const episodeSuffix = episodeInfo
          ? ` · S${String(episodeInfo.seasonNumber).padStart(2, "0")}E${String(episodeInfo.episodeNumber).padStart(2, "0")}`
          : "";
        const hoursOld = Math.max(1, (Date.now() - activityTime.getTime()) / 3_600_000);
        const isFriend = friendSet.has(row.activity.userId);
        const score =
          (isFriend ? 22 : followingSet.has(row.activity.userId) ? 14 : 6) + 75 / hoursOld;
        feedItems.push({
          id: `activity:${row.activity.id}`,
          kind: "activity",
          actionType: row.activity.isRewatch ? "rewatched" : "watched",
          createdAt: activityTime.toISOString(),
          rankReason:
            mode === "ranked"
              ? isFriend
                ? "Recent watch from a friend"
                : "Recent watch activity"
              : null,
          author: row.author,
          title: `${row.activity.isRewatch ? "Rewatched" : "Watched"} ${row.media.title}${episodeSuffix}`,
          // Personal watch notes are private and must never be published in the community feed
          summary: null,
          mediaItem: row.media,
          episode: episodeInfo,
          rating: null,
          containsSpoilers: false,
          collectionItemCount: null,
          targetId: row.activity.id,
          reactionCount: 0,
          commentCount: 0,
          myReactions: [],
          _score: score,
        });
      }
    }

    // 3. Significant library updates (#311): completed / started / planned / rated
    if (kind === "all" || kind === "library") {
      const libRows =
        scopedAuthorIds && scopedAuthorIds.length === 0
          ? []
          : await withSystemBypassRls(deps.db, async (tx) =>
              tx
                .select({
                  entry: userMedia,
                  author: {
                    id: users.id,
                    username: users.username,
                    displayName: users.displayName,
                    avatarUrl: users.avatarUrl,
                  },
                  media: {
                    id: mediaItems.id,
                    mediaType: mediaItems.mediaType,
                    title: mediaItems.title,
                    posterUrl: mediaItems.posterUrl,
                  },
                })
                .from(userMedia)
                .innerJoin(users, eq(userMedia.userId, users.id))
                .innerJoin(mediaItems, eq(userMedia.mediaItemId, mediaItems.id))
                .where(
                  and(
                    eq(users.isActive, true),
                    inArray(userMedia.status, ["completed", "in_progress", "planned"]),
                    ...(scopedAuthorIds ? [inArray(userMedia.userId, scopedAuthorIds)] : []),
                  ),
                )
                .orderBy(desc(userMedia.updatedAt))
                .limit(perSourceLimit),
            );

      const libBatch = await batchRelationAndPrivacy(
        deps.db,
        auth.user.id,
        libRows.filter((r) => canIncludeAuthor(r.entry.userId)).map((r) => r.entry.userId),
      );

      for (const row of libRows) {
        if (!canIncludeAuthor(row.entry.userId)) continue;
        const priv = libBatch.getPrivacy(row.entry.userId);
        const rel = libBatch.getRelation(row.entry.userId);
        if (!priv.autoPublishActivity) continue;
        if (row.entry.userId !== auth.user.id && !canViewSection(priv.libraryVisibility, rel)) {
          continue;
        }
        // Deduplicate against a watch activity or review for the same user+media within 10 minutes
        const pairKey = `${row.entry.userId}:${row.entry.mediaItemId}`;
        const existingTs = recentActivityPairs.get(pairKey);
        if (
          kind === "all" &&
          existingTs !== undefined &&
          Math.abs(existingTs - row.entry.updatedAt.getTime()) < 10 * 60_000
        ) {
          continue;
        }

        const actionType =
          row.entry.status === "completed"
            ? "completed"
            : row.entry.status === "in_progress"
              ? "started"
              : "planned";
        const verb =
          actionType === "completed"
            ? "Completed"
            : actionType === "started"
              ? "Started watching"
              : "Added to library";
        const hoursOld = Math.max(1, (Date.now() - row.entry.updatedAt.getTime()) / 3_600_000);
        const isFriend = friendSet.has(row.entry.userId);
        const score = (isFriend ? 18 : followingSet.has(row.entry.userId) ? 11 : 4) + 55 / hoursOld;

        feedItems.push({
          id: `library:${row.entry.id}`,
          kind: "library",
          actionType,
          createdAt: row.entry.updatedAt.toISOString(),
          rankReason: mode === "ranked" ? "Recent library update" : null,
          author: row.author,
          title: `${verb} ${row.media.title}`,
          // Personal library notes are private and must never be published in the community feed
          summary: null,
          mediaItem: row.media,
          episode: null,
          rating: row.entry.rating !== null ? Number(row.entry.rating) : null,
          containsSpoilers: false,
          collectionItemCount: null,
          targetId: row.entry.id,
          reactionCount: 0,
          commentCount: 0,
          myReactions: [],
          _score: score,
        });
      }
    }

    // 4. Shared collections (#311)
    if (kind === "all" || kind === "collection") {
      const colRows =
        scopedAuthorIds && scopedAuthorIds.length === 0
          ? []
          : await withSystemBypassRls(deps.db, async (tx) =>
              tx
                .select({
                  collection: collections,
                  author: {
                    id: users.id,
                    username: users.username,
                    displayName: users.displayName,
                    avatarUrl: users.avatarUrl,
                  },
                  itemCount: sql<number>`COUNT(${collectionItems.id})::int`,
                })
                .from(collections)
                .innerJoin(users, eq(collections.userId, users.id))
                .leftJoin(collectionItems, eq(collectionItems.collectionId, collections.id))
                .where(
                  and(
                    eq(users.isActive, true),
                    ne(collections.visibility, "private"),
                    ...(scopedAuthorIds ? [inArray(collections.userId, scopedAuthorIds)] : []),
                  ),
                )
                .groupBy(collections.id, users.id)
                .orderBy(desc(collections.updatedAt))
                .limit(20),
            );

      const colBatch = await batchRelationAndPrivacy(
        deps.db,
        auth.user.id,
        colRows
          .filter((r) => canIncludeAuthor(r.collection.userId))
          .map((r) => r.collection.userId),
      );

      for (const row of colRows) {
        if (!canIncludeAuthor(row.collection.userId)) continue;
        if (row.collection.userId !== auth.user.id) {
          const priv = colBatch.getPrivacy(row.collection.userId);
          const rel = colBatch.getRelation(row.collection.userId);
          if (
            !canViewSection(priv.listsVisibility, rel) ||
            !canViewSection(normalizeVisibility(row.collection.visibility), rel)
          ) {
            continue;
          }
        }

        const hoursOld = Math.max(1, (Date.now() - row.collection.updatedAt.getTime()) / 3_600_000);
        const isFriend = friendSet.has(row.collection.userId);
        const score =
          (isFriend ? 24 : followingSet.has(row.collection.userId) ? 13 : 5) + 65 / hoursOld;
        feedItems.push({
          id: `collection:${row.collection.id}`,
          kind: "collection",
          actionType: "collection_shared",
          createdAt: row.collection.updatedAt.toISOString(),
          rankReason: mode === "ranked" ? "Shared collection" : null,
          author: row.author,
          title: row.collection.name,
          summary: row.collection.description,
          mediaItem: null,
          episode: null,
          rating: null,
          containsSpoilers: false,
          collectionItemCount: Number(row.itemCount ?? 0),
          targetId: row.collection.id,
          reactionCount: 0,
          commentCount: 0,
          myReactions: [],
          _score: score,
        });
      }
    }

    // Populate real reactionCount, myReactions & commentCount on review and collection items (#213, #311)
    const interactiveKinds = ["review", "collection"] as const;
    for (const targetKind of interactiveKinds) {
      const targetIds = feedItems
        .filter((item) => item.kind === targetKind)
        .map((item) => item.targetId);
      if (targetIds.length === 0) continue;

      const [feedReactions, feedComments] = await Promise.all([
        deps.db
          .select({
            targetId: socialReactions.targetId,
            userId: socialReactions.userId,
            reaction: socialReactions.reaction,
          })
          .from(socialReactions)
          .where(
            and(
              eq(socialReactions.targetType, targetKind),
              inArray(socialReactions.targetId, targetIds),
            ),
          ),
        deps.db
          .select({ targetId: socialComments.targetId, userId: socialComments.userId })
          .from(socialComments)
          .where(
            and(
              eq(socialComments.targetType, targetKind),
              eq(socialComments.isHidden, false),
              inArray(socialComments.targetId, targetIds),
            ),
          ),
      ]);
      const reactionCounts = new Map<string, number>();
      const myReactionsMap = new Map<string, ReactionType[]>();
      for (const r of feedReactions) {
        if (blocked.has(r.userId)) continue;
        reactionCounts.set(r.targetId, (reactionCounts.get(r.targetId) ?? 0) + 1);
        if (r.userId === auth.user.id) {
          const list = myReactionsMap.get(r.targetId) ?? [];
          list.push(r.reaction as ReactionType);
          myReactionsMap.set(r.targetId, list);
        }
      }
      const commentCounts = new Map<string, number>();
      for (const cm of feedComments) {
        if (blocked.has(cm.userId)) continue;
        commentCounts.set(cm.targetId, (commentCounts.get(cm.targetId) ?? 0) + 1);
      }
      for (const item of feedItems) {
        if (item.kind === targetKind) {
          item.reactionCount = reactionCounts.get(item.targetId) ?? 0;
          item.commentCount = commentCounts.get(item.targetId) ?? 0;
          item.myReactions = myReactionsMap.get(item.targetId) ?? [];
        }
      }
    }

    if (mode === "ranked") {
      feedItems.sort((a, b) => b._score - a._score);
    } else {
      feedItems.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    const sliced = feedItems.slice(offset, offset + limit);
    const hasMore = feedItems.length > offset + limit;

    return c.json(
      {
        mode,
        scope,
        kind,
        hasMore,
        items: sliced.map(({ _score: _ignored, ...rest }) => rest),
      },
      200,
    );
  });

  // â”€â”€ Shared Collection Collaborators (PD-035) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  app.post("/api/v1/collections/:collectionId/collaborators", async (c) => {
    const auth = getAuthContext(c);
    const collectionId = c.req.param("collectionId");
    const body = (await c.req.json()) as { username?: string; role?: "editor" | "viewer" };
    if (!body.username) {
      return c.json({ error: { code: "VALIDATION_ERROR", message: "username is required" } }, 400);
    }

    const owned = await withUserContext(deps.db, auth.user.id, async (tx) => {
      const [row] = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.id, collectionId), eq(collections.userId, auth.user.id)))
        .limit(1);
      return Boolean(row);
    });
    if (!owned) {
      return c.json({ error: { code: "NOT_FOUND", message: "Collection not found" } }, 404);
    }

    const [target] = await deps.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(sql`LOWER(${users.username}) = ${body.username.trim().toLowerCase()}`)
      .limit(1);
    if (!target || (await isBlockedBetween(deps.db, auth.user.id, target.id))) {
      return c.json({ error: { code: "NOT_FOUND", message: "User not found" } }, 404);
    }

    const role = body.role === "viewer" ? "viewer" : "editor";
    await deps.db
      .insert(collectionCollaborators)
      .values({
        collectionId,
        userId: target.id,
        role,
        status: "accepted",
        addedByUserId: auth.user.id,
      })
      .onConflictDoUpdate({
        target: [collectionCollaborators.collectionId, collectionCollaborators.userId],
        set: { role },
      });

    return c.json({ userId: target.id, username: target.username, role }, 201);
  });

  app.get("/api/v1/collections/:collectionId/collaborators", async (c) => {
    const auth = getAuthContext(c);
    const collectionId = c.req.param("collectionId");
    const canViewCollaborators = await withSystemBypassRls(deps.db, async (tx) => {
      const [owned] = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.id, collectionId), eq(collections.userId, auth.user.id)))
        .limit(1);
      if (owned) return true;
      const [collab] = await tx
        .select({ id: collectionCollaborators.id })
        .from(collectionCollaborators)
        .where(
          and(
            eq(collectionCollaborators.collectionId, collectionId),
            eq(collectionCollaborators.userId, auth.user.id),
            eq(collectionCollaborators.status, "accepted"),
          ),
        )
        .limit(1);
      return Boolean(collab);
    });
    if (!canViewCollaborators) {
      return c.json({ error: { code: "NOT_FOUND", message: "Collection not found" } }, 404);
    }

    const rows = await deps.db
      .select({
        userId: users.id,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
        role: collectionCollaborators.role,
        createdAt: collectionCollaborators.createdAt,
      })
      .from(collectionCollaborators)
      .innerJoin(users, eq(users.id, collectionCollaborators.userId))
      .where(eq(collectionCollaborators.collectionId, collectionId))
      .orderBy(desc(collectionCollaborators.createdAt));

    return c.json(
      {
        items: rows.map((r) => ({
          userId: r.userId,
          username: r.username,
          displayName: r.displayName,
          avatarUrl: r.avatarUrl,
          role: r.role,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      200,
    );
  });

  app.delete("/api/v1/collections/:collectionId/collaborators/self", async (c) => {
    const auth = getAuthContext(c);
    const collectionId = c.req.param("collectionId");
    const deleted = await deps.db
      .delete(collectionCollaborators)
      .where(
        and(
          eq(collectionCollaborators.collectionId, collectionId),
          eq(collectionCollaborators.userId, auth.user.id),
        ),
      )
      .returning({ id: collectionCollaborators.id });
    if (deleted.length === 0) {
      return c.json(
        { error: { code: "NOT_FOUND", message: "Collaborator membership not found" } },
        404,
      );
    }
    return c.body(null, 204);
  });

  app.delete("/api/v1/collections/:collectionId/collaborators/:userId", async (c) => {
    const auth = getAuthContext(c);
    const collectionId = c.req.param("collectionId");
    const targetUserId = c.req.param("userId");
    const owned = await withUserContext(deps.db, auth.user.id, async (tx) => {
      const [row] = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(and(eq(collections.id, collectionId), eq(collections.userId, auth.user.id)))
        .limit(1);
      return Boolean(row);
    });
    if (!owned) {
      return c.json({ error: { code: "NOT_FOUND", message: "Collection not found" } }, 404);
    }

    await deps.db
      .delete(collectionCollaborators)
      .where(
        and(
          eq(collectionCollaborators.collectionId, collectionId),
          eq(collectionCollaborators.userId, targetUserId),
        ),
      );
    return c.body(null, 204);
  });

  // â”€â”€ Complete Moderation: Reports, Actions Audit, Appeals (PD-038) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const createReportRoute = createRoute({
    method: "post",
    path: "/api/v1/moderation/reports",
    tags: ["Moderation"],
    summary: "Submit a moderation report for a user, review, comment, poll, or collection",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: createModerationReportSchema } },
      },
    },
    responses: {
      201: {
        description: "Report filed",
        content: {
          "application/json": { schema: z.object({ id: z.string().uuid(), status: z.string() }) },
        },
      },
      404: {
        description: "Target not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(createReportRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");
    const targetExists =
      body.targetType === "user"
        ? await ensureUserExists(deps.db, body.targetId)
        : await isCommunityTargetVisible(deps.db, auth.user.id, body.targetType, body.targetId);
    if (!targetExists) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Report target not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }
    const [created] = await deps.db
      .insert(moderationReports)
      .values({
        reporterId: auth.user.id,
        targetType: body.targetType,
        targetId: body.targetId,
        category: body.category,
        reason: body.reason,
        status: "open",
      })
      .returning({ id: moderationReports.id, status: moderationReports.status });
    return c.json(
      { id: created?.id ?? crypto.randomUUID(), status: created?.status ?? "open" },
      201,
    );
  });

  app.get("/api/v1/moderation/reports", requireRole("ADMIN"), async (c) => {
    const statusFilter = c.req.query("status");
    const targetTypeFilter = c.req.query("targetType");
    const conditions = [];
    if (statusFilter && ["open", "resolved", "dismissed"].includes(statusFilter)) {
      conditions.push(eq(moderationReports.status, statusFilter));
    }
    if (
      targetTypeFilter &&
      ["user", "review", "comment", "collection"].includes(targetTypeFilter)
    ) {
      conditions.push(eq(moderationReports.targetType, targetTypeFilter));
    }

    const rows = await deps.db
      .select()
      .from(moderationReports)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(moderationReports.createdAt))
      .limit(100);

    const userIds = Array.from(
      new Set(
        rows
          .flatMap((r) => [r.reporterId, r.resolvedByUserId])
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const userMap = new Map<string, { username: string; displayName: string | null }>();
    if (userIds.length > 0) {
      const userRows = await deps.db
        .select({ id: users.id, username: users.username, displayName: users.displayName })
        .from(users)
        .where(inArray(users.id, userIds));
      for (const u of userRows) {
        userMap.set(u.id, { username: u.username, displayName: u.displayName });
      }
    }

    return c.json(
      {
        items: rows.map((r) => ({
          id: r.id,
          reporterId: r.reporterId,
          reporterUsername: r.reporterId ? (userMap.get(r.reporterId)?.username ?? null) : null,
          reporterDisplayName: r.reporterId
            ? (userMap.get(r.reporterId)?.displayName ?? null)
            : null,
          targetType: r.targetType,
          targetId: r.targetId,
          category: r.category,
          reason: r.reason,
          status: r.status,
          resolvedByUsername: r.resolvedByUserId
            ? (userMap.get(r.resolvedByUserId)?.username ?? null)
            : null,
          resolutionNote: r.resolutionNote,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      200,
    );
  });

  const resolveReportRoute = createRoute({
    method: "post",
    path: "/api/v1/moderation/reports/{reportId}/resolve",
    tags: ["Moderation"],
    summary: "Resolve a moderation report and log an immutable moderation action (ADMIN only)",
    middleware: [requireRole("ADMIN")] as const,
    request: {
      params: z.object({ reportId: z.string().uuid() }),
      body: {
        required: true,
        content: { "application/json": { schema: resolveModerationReportSchema } },
      },
    },
    responses: {
      200: {
        description: "Report resolved & action logged",
        content: { "application/json": { schema: z.object({ actionId: z.string().uuid() }) } },
      },
      403: {
        description: "Cannot suspend the instance OWNER account",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Report not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(resolveReportRoute, async (c) => {
    const auth = getAuthContext(c);
    const { reportId } = c.req.valid("param");
    const body = c.req.valid("json");

    const [report] = await deps.db
      .select()
      .from(moderationReports)
      .where(eq(moderationReports.id, reportId))
      .limit(1);

    if (!report) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Report not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    if (body.action === "suspend_user" && report.targetType === "user") {
      const [targetUser] = await deps.db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, report.targetId))
        .limit(1);
      if (targetUser?.role === "OWNER") {
        return c.json(
          {
            error: {
              code: "FORBIDDEN" as const,
              message: "Cannot suspend the instance OWNER account",
              requestId: c.get("requestId"),
            },
          },
          403,
        );
      }
    }

    const actionId = await deps.db.transaction(async (tx) => {
      if (body.action === "hide_content" || body.action === "restore_content") {
        const hidden = body.action === "hide_content";
        if (report.targetType === "review") {
          await tx.update(reviews).set({ isHidden: hidden }).where(eq(reviews.id, report.targetId));
        } else if (report.targetType === "comment") {
          await tx
            .update(socialComments)
            .set({ isHidden: hidden })
            .where(eq(socialComments.id, report.targetId));
        } else if (report.targetType === "poll") {
          await tx.update(polls).set({ isHidden: hidden }).where(eq(polls.id, report.targetId));
        }
      } else if (body.action === "suspend_user" && report.targetType === "user") {
        await tx.update(users).set({ isActive: false }).where(eq(users.id, report.targetId));
      } else if (body.action === "unsuspend_user" && report.targetType === "user") {
        await tx.update(users).set({ isActive: true }).where(eq(users.id, report.targetId));
      }

      await tx
        .update(moderationReports)
        .set({
          status: body.action === "dismiss" ? "dismissed" : "resolved",
          resolvedByUserId: auth.user.id,
          resolutionNote: body.reason,
          updatedAt: new Date(),
        })
        .where(eq(moderationReports.id, reportId));

      const [act] = await tx
        .insert(moderationActions)
        .values({
          moderatorId: auth.user.id,
          reportId,
          targetType: report.targetType,
          targetId: report.targetId,
          action: body.action,
          reason: body.reason,
        })
        .returning({ id: moderationActions.id });

      return act?.id ?? crypto.randomUUID();
    });

    return c.json({ actionId }, 200);
  });

  // User-facing moderation self-service endpoints (#214)
  app.get("/api/v1/moderation/my-actions", async (c) => {
    const auth = getAuthContext(c);
    const [ownReviewIds, ownCommentIds, appeals] = await Promise.all([
      deps.db.select({ id: reviews.id }).from(reviews).where(eq(reviews.userId, auth.user.id)),
      deps.db
        .select({ id: socialComments.id })
        .from(socialComments)
        .where(eq(socialComments.userId, auth.user.id)),
      deps.db
        .select()
        .from(moderationAppeals)
        .where(eq(moderationAppeals.userId, auth.user.id))
        .orderBy(desc(moderationAppeals.createdAt))
        .limit(50),
    ]);

    const targetIds = [
      auth.user.id,
      ...ownReviewIds.map((r) => r.id),
      ...ownCommentIds.map((cm) => cm.id),
    ];

    const actions = await deps.db
      .select()
      .from(moderationActions)
      .where(inArray(moderationActions.targetId, targetIds))
      .orderBy(desc(moderationActions.createdAt))
      .limit(50);

    const appealByAction = new Map(appeals.map((a) => [a.actionId, a]));
    return c.json(
      {
        items: actions.map((a) => {
          const existingAppeal = appealByAction.get(a.id);
          return {
            id: a.id,
            actionType: a.action,
            targetType: a.targetType,
            targetId: a.targetId,
            reason: a.reason,
            createdAt: a.createdAt.toISOString(),
            appeal: existingAppeal
              ? {
                  id: existingAppeal.id,
                  status: existingAppeal.status,
                  resolutionNotes: existingAppeal.decisionNote,
                  createdAt: existingAppeal.createdAt.toISOString(),
                }
              : null,
          };
        }),
      },
      200,
    );
  });

  app.get("/api/v1/moderation/my-reports", async (c) => {
    const auth = getAuthContext(c);
    const rows = await deps.db
      .select()
      .from(moderationReports)
      .where(eq(moderationReports.reporterId, auth.user.id))
      .orderBy(desc(moderationReports.createdAt))
      .limit(50);
    return c.json(
      {
        items: rows.map((r) => ({
          id: r.id,
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          status: r.status,
          resolutionNotes: r.resolutionNote,
          createdAt: r.createdAt.toISOString(),
          resolvedAt: r.status !== "open" ? r.updatedAt.toISOString() : null,
        })),
      },
      200,
    );
  });

  app.get("/api/v1/moderation/actions", requireRole("ADMIN"), async (c) => {
    const rows = await deps.db
      .select()
      .from(moderationActions)
      .orderBy(desc(moderationActions.createdAt))
      .limit(100);
    return c.json(
      {
        items: rows.map((r) => ({
          id: r.id,
          moderatorId: r.moderatorId,
          reportId: r.reportId,
          targetType: r.targetType,
          targetId: r.targetId,
          action: r.action,
          reason: r.reason,
          createdAt: r.createdAt.toISOString(),
        })),
      },
      200,
    );
  });

  const createAppealRoute = createRoute({
    method: "post",
    path: "/api/v1/moderation/appeals",
    tags: ["Moderation"],
    summary: "Submit an appeal against a moderation action (PD-038)",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: createModerationAppealSchema } },
      },
    },
    responses: {
      201: {
        description: "Appeal submitted",
        content: {
          "application/json": { schema: z.object({ id: z.string().uuid(), status: z.string() }) },
        },
      },
      403: {
        description: "Only the subject of the moderation action may appeal it",
        content: { "application/json": { schema: apiErrorSchema } },
      },
      404: {
        description: "Moderation action not found",
        content: { "application/json": { schema: apiErrorSchema } },
      },
    },
  });

  app.openapi(createAppealRoute, async (c) => {
    const auth = getAuthContext(c);
    const body = c.req.valid("json");
    const [action] = await deps.db
      .select({
        id: moderationActions.id,
        targetType: moderationActions.targetType,
        targetId: moderationActions.targetId,
      })
      .from(moderationActions)
      .where(eq(moderationActions.id, body.actionId))
      .limit(1);
    if (!action) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Moderation action not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const subjectUserId = await resolveModerationActionSubjectUserId(deps.db, action);
    if (!subjectUserId || subjectUserId !== auth.user.id) {
      return c.json(
        {
          error: {
            code: "FORBIDDEN" as const,
            message: "You can only appeal moderation actions targeting your own account or content",
            requestId: c.get("requestId"),
          },
        },
        403,
      );
    }

    const [created] = await deps.db
      .insert(moderationAppeals)
      .values({
        userId: auth.user.id,
        actionId: body.actionId,
        reason: body.reason,
        status: "open",
      })
      .returning({ id: moderationAppeals.id, status: moderationAppeals.status });
    return c.json(
      { id: created?.id ?? crypto.randomUUID(), status: created?.status ?? "open" },
      201,
    );
  });

  app.get("/api/v1/moderation/appeals", requireRole("ADMIN"), async (c) => {
    const rows = await deps.db
      .select()
      .from(moderationAppeals)
      .orderBy(desc(moderationAppeals.createdAt))
      .limit(100);
    return c.json({ items: rows }, 200);
  });

  app.post("/api/v1/moderation/appeals/:appealId/resolve", requireRole("ADMIN"), async (c) => {
    const auth = getAuthContext(c);
    const appealId = c.req.param("appealId");
    const raw = (await c.req.json().catch(() => ({}))) as {
      status?: string;
      decisionNote?: string;
    };
    const nextStatus = raw.status === "upheld" || raw.status === "overturned" ? raw.status : null;
    if (!nextStatus) {
      return c.json(
        {
          error: {
            code: "VALIDATION_ERROR" as const,
            message: "Status must be 'upheld' or 'overturned'",
            requestId: c.get("requestId"),
          },
        },
        400,
      );
    }

    const [appeal] = await deps.db
      .select()
      .from(moderationAppeals)
      .where(eq(moderationAppeals.id, appealId))
      .limit(1);
    if (!appeal) {
      return c.json(
        {
          error: {
            code: "NOT_FOUND" as const,
            message: "Moderation appeal not found",
            requestId: c.get("requestId"),
          },
        },
        404,
      );
    }

    const [updated] = await deps.db
      .update(moderationAppeals)
      .set({
        status: nextStatus,
        reviewedByUserId: auth.user.id,
        decisionNote: raw.decisionNote?.trim() || null,
        updatedAt: new Date(),
      })
      .where(eq(moderationAppeals.id, appealId))
      .returning();

    if (nextStatus === "overturned") {
      const [origAction] = await deps.db
        .select()
        .from(moderationActions)
        .where(eq(moderationActions.id, appeal.actionId))
        .limit(1);
      if (origAction?.action === "suspend_user" && origAction.targetType === "user") {
        await deps.db
          .update(users)
          .set({ isActive: true, updatedAt: new Date() })
          .where(eq(users.id, origAction.targetId));
      } else if (origAction?.action === "hide_content" && origAction.targetType === "review") {
        await deps.db
          .update(reviews)
          .set({ isHidden: false, updatedAt: new Date() })
          .where(eq(reviews.id, origAction.targetId));
      } else if (origAction?.action === "hide_content" && origAction.targetType === "comment") {
        await deps.db
          .update(socialComments)
          .set({ isHidden: false, updatedAt: new Date() })
          .where(eq(socialComments.id, origAction.targetId));
      }
    }

    return c.json({ appeal: updated }, 200);
  });
}

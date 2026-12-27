-- Issue #312: Unify follows and friendships so mutual accepted follows automatically form friendships.
-- Issue #310: Enable auto_publish_activity by default so watched content appears in Community feed
-- (still strictly governed by activity_visibility, blocks, and mutes).

-- 1. Migrate existing accepted friendships into bidirectional accepted user_follows.
INSERT INTO "user_follows" ("follower_id", "following_id", "status", "created_at")
SELECT "requester_id", "addressee_id", 'accepted', "created_at"
FROM "user_friendships"
WHERE "status" = 'accepted'
ON CONFLICT ("follower_id", "following_id")
DO UPDATE SET "status" = 'accepted';

INSERT INTO "user_follows" ("follower_id", "following_id", "status", "created_at")
SELECT "addressee_id", "requester_id", 'accepted', "created_at"
FROM "user_friendships"
WHERE "status" = 'accepted'
ON CONFLICT ("follower_id", "following_id")
DO UPDATE SET "status" = 'accepted';

-- 2. Migrate pending friendship requests into unidirectional follows (respecting require_follow_approval).
INSERT INTO "user_follows" ("follower_id", "following_id", "status", "created_at")
SELECT
  f."requester_id",
  f."addressee_id",
  CASE WHEN COALESCE(p."require_follow_approval", false) THEN 'pending' ELSE 'accepted' END,
  f."created_at"
FROM "user_friendships" f
LEFT JOIN "user_privacy_settings" p ON p."user_id" = f."addressee_id"
WHERE f."status" = 'pending'
ON CONFLICT ("follower_id", "following_id") DO NOTHING;

-- 3. Default auto_publish_activity to true for new privacy rows.
ALTER TABLE "user_privacy_settings"
  ALTER COLUMN "auto_publish_activity" SET DEFAULT true;

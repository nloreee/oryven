-- Align RLS bypass setting value to 'on' (matching withSystemBypassRls and all other policies)
-- Migrations 0039 and 0040 mistakenly checked for 'true', causing withSystemBypassRls writes/reads
-- under the non-superuser oryven_app role to fail with RLS violations.

DROP POLICY IF EXISTS "user_notifications_owner_isolation" ON "user_notifications";
CREATE POLICY "user_notifications_owner_isolation"
  ON "user_notifications"
  USING (
    current_setting('app.bypass_rls', true) = 'on'
    OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'on'
    OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

DROP POLICY IF EXISTS "user_tv_ignores_owner_isolation" ON "user_tv_ignores";
CREATE POLICY "user_tv_ignores_owner_isolation"
  ON "user_tv_ignores"
  USING (
    current_setting('app.bypass_rls', true) = 'on'
    OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  )
  WITH CHECK (
    current_setting('app.bypass_rls', true) = 'on'
    OR user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
  );

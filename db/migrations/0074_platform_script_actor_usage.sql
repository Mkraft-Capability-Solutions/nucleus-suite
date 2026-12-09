-- Fix platform.script_actor(): a setup script may act only on an owner-role session, never on an app_runtime session.
-- 0057 tested pg_has_role(session_user, 'app_runtime', 'MEMBER'). On PostgreSQL 16+ the role that CREATED app_runtime
-- holds an admin-option membership (INHERIT FALSE, SET FALSE), so MEMBER is true for the owner as well and no script
-- could ever act (company creation by seed:company failed with FORBIDDEN). The runtime login inherits app_runtime
-- (USAGE true); the owner does not (USAGE false), so USAGE is the correct test. Approved by the owner 2026-11-29.
-- Reversal: re-create the 0057 definition (MEMBER instead of USAGE).
CREATE OR REPLACE FUNCTION platform.script_actor() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT pg_has_role(session_user, 'app_runtime', 'USAGE')
    AND nullif(current_setting('app.platform_script', true), '') ~ '^[a-z][a-z0-9:_-]{2,60}$'
    THEN current_setting('app.platform_script', true) END
$$;

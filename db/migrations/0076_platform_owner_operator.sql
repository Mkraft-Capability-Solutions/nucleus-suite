-- Owner directive 2026-12-08: the platform owner is a hidden operator like the break-glass admin. It has no
-- application user, no membership, and no plaintext email anywhere (HMAC only); it signs in at /platform/login with
-- password + TOTP and is invisible to every lower level.
-- * platform.operators gets role_code ('platform_admin' | 'platform_owner'); existing rows are 'platform_admin'.
-- * One active operator per role (replaces the single-active index).
-- * platform.current_actor() reports the operator's role as the actor kind.
ALTER TABLE platform.operators ADD COLUMN IF NOT EXISTS role_code text NOT NULL DEFAULT 'platform_admin';
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_operators_role_code_ck') THEN
    ALTER TABLE platform.operators ADD CONSTRAINT platform_operators_role_code_ck CHECK (role_code IN ('platform_admin', 'platform_owner'));
  END IF;
END $$;
--> statement-breakpoint
DROP INDEX IF EXISTS platform.platform_operators_single_active_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS platform_operators_single_active_role_uq ON platform.operators (role_code) WHERE status = 'active';
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.current_actor() RETURNS TABLE (kind text, ref text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE proof text := nullif(current_setting('app.platform_proof', true), ''); h bytea; script text;
BEGIN
  IF proof IS NULL OR length(proof) > 256 THEN
    script := platform.script_actor();
    IF script IS NOT NULL THEN RETURN QUERY SELECT 'script'::text, script; END IF;
    RETURN;
  END IF;
  h := digest(proof, 'sha256');
  RETURN QUERY
    SELECT o.role_code, o.id::text FROM platform.operator_sessions s JOIN platform.operators o ON o.id = s.operator_id
    WHERE s.token_hash = h AND s.revoked_at IS NULL AND s.expires_at > now() AND o.status = 'active';
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY
    SELECT g.role_code, m.user_id FROM platform.principal_mfa_sessions m
    JOIN public.session a ON a.id = m.auth_session_id AND a.user_id = m.user_id AND a.expires_at > now()
    JOIN platform.role_grants g ON g.user_id = m.user_id AND g.revoked_at IS NULL
    WHERE m.token_hash = h AND m.revoked_at IS NULL AND m.expires_at > now()
    LIMIT 1;
END $$;

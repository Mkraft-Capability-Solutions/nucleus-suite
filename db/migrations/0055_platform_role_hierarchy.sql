-- 0055: Platform role hierarchy (ADR NEW_0018, accepted). Expand-only and re-runnable.
--
-- L0 break-glass supreme admin (platform.operators, actor kind 'platform_admin'), L1 platform_owner, L2 super_admin.
-- * platform.roles gets a numeric `level` and the `platform_owner` role; display names come from this table.
-- * One active platform role per user.
-- * platform.tenant_ownership: which super admin operates a tenant (NULL = held by the platform owner(s); D1 backfill).
-- * Scope is enforced in SQL: requests set app.platform_actor_kind / app.platform_actor_ref; the functions below verify
--   that claim against the grant tables and every read of grants, ownership and audit goes through security-barrier
--   views. app_runtime loses direct SELECT/INSERT/UPDATE on role_grants and tenant_ownership and SELECT on audit_events;
--   writes go through SECURITY DEFINER functions that re-check delegation and append the audit row.
-- * D7: audit rows written by the supreme admin are visible to the supreme admin only.
-- * D6: TOTP enrolment and step-up sessions for platform owners and super admins.
-- Audit triggers are never disabled; nothing here updates or deletes an audit row.

ALTER TABLE platform.roles ADD COLUMN IF NOT EXISTS level integer;
--> statement-breakpoint
INSERT INTO platform.roles (code, display_name, level) VALUES ('platform_owner', 'Platform owner', 10)
  ON CONFLICT (code) DO UPDATE SET level = EXCLUDED.level, display_name = coalesce(platform.roles.display_name, EXCLUDED.display_name);
--> statement-breakpoint
UPDATE platform.roles SET level = 20 WHERE code = 'super_admin' AND level IS NULL;
--> statement-breakpoint
UPDATE platform.roles SET display_name = 'Super admin' WHERE code = 'super_admin' AND display_name IS NULL;
--> statement-breakpoint
ALTER TABLE platform.role_grants ADD COLUMN IF NOT EXISTS granted_by_user_id text REFERENCES public."user"(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE platform.role_grants ADD COLUMN IF NOT EXISTS revoked_by_user_id text REFERENCES public."user"(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS platform_role_grants_one_active_uq ON platform.role_grants (user_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
ALTER TABLE platform.audit_events DROP CONSTRAINT IF EXISTS audit_events_actor_kind_check;
--> statement-breakpoint
ALTER TABLE platform.audit_events DROP CONSTRAINT IF EXISTS platform_audit_events_actor_kind_check;
--> statement-breakpoint
ALTER TABLE platform.audit_events ADD CONSTRAINT platform_audit_events_actor_kind_check
  CHECK (actor_kind IN ('platform_admin', 'platform_owner', 'super_admin', 'script'));
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.tenant_ownership (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner_user_id text REFERENCES public."user"(id) ON DELETE RESTRICT,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_by_kind text NOT NULL CHECK (assigned_by_kind IN ('platform_admin', 'platform_owner', 'super_admin', 'script', 'system')),
  assigned_by_ref text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_tenant_ownership_owner_idx ON platform.tenant_ownership (owner_user_id) WHERE owner_user_id IS NOT NULL;
--> statement-breakpoint
-- D6: one TOTP enrolment per platform-role user. The secret is readable only by the platform definer functions
-- (migration 0057), which verify codes inside the database; app_runtime sees only user_id and confirmed_at.
CREATE TABLE IF NOT EXISTS platform.principal_mfa (
  user_id text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
  totp_secret bytea NOT NULL CHECK (octet_length(totp_secret) BETWEEN 16 AND 64),
  totp_last_step bigint NOT NULL DEFAULT 0,
  confirmed_at timestamptz,
  failed_count integer NOT NULL DEFAULT 0,
  failed_window_started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
-- A verified second factor, bound to one application session (only the SHA-256 of the cookie token is stored).
CREATE TABLE IF NOT EXISTS platform.principal_mfa_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  user_id text NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  auth_session_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_principal_mfa_sessions_user_idx ON platform.principal_mfa_sessions (user_id, expires_at);
--> statement-breakpoint
-- The actor claimed by the request, verified against the control-plane tables (a forged setting proves nothing).
CREATE OR REPLACE FUNCTION platform.verified_actor_kind() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT CASE nullif(current_setting('app.platform_actor_kind', true), '')
    WHEN 'platform_admin' THEN (SELECT 'platform_admin' FROM platform.operators o
      WHERE o.id::text = current_setting('app.platform_actor_ref', true) AND o.status = 'active')
    WHEN 'platform_owner' THEN (SELECT 'platform_owner' FROM platform.role_grants g
      WHERE g.user_id = current_setting('app.platform_actor_ref', true) AND g.role_code = 'platform_owner' AND g.revoked_at IS NULL)
    WHEN 'super_admin' THEN (SELECT 'super_admin' FROM platform.role_grants g
      WHERE g.user_id = current_setting('app.platform_actor_ref', true) AND g.role_code = 'super_admin' AND g.revoked_at IS NULL)
    ELSE NULL END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.actor_ref() RETURNS text LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT nullif(current_setting('app.platform_actor_ref', true), '')
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.level_of(kind text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE kind WHEN 'platform_admin' THEN 0 WHEN 'platform_owner' THEN 10 WHEN 'super_admin' THEN 20 ELSE NULL END
$$;
--> statement-breakpoint
-- The single source of tenant scope: supreme and owner see all, a super admin its owned tenants, anyone else none.
CREATE OR REPLACE FUNCTION platform.tenant_in_scope(candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT CASE platform.verified_actor_kind()
    WHEN 'platform_admin' THEN true
    WHEN 'platform_owner' THEN true
    WHEN 'super_admin' THEN EXISTS (SELECT 1 FROM platform.tenant_ownership o
      WHERE o.tenant_id = candidate AND o.owner_user_id = platform.actor_ref())
    ELSE false END
$$;
--> statement-breakpoint
-- Active platform role of a user (code, display name, level). Used to resolve the principal before a scope exists.
CREATE OR REPLACE FUNCTION platform.active_role_of(subject text)
RETURNS TABLE (role_code text, display_name text, level integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT g.role_code, coalesce(nullif(trim(r.display_name), ''), r.code), r.level
  FROM platform.role_grants g JOIN platform.roles r ON r.code = g.role_code
  WHERE g.user_id = subject AND g.revoked_at IS NULL
  LIMIT 1
$$;
--> statement-breakpoint
-- True when this user must not appear to the current actor (a super admin never sees another platform principal).
CREATE OR REPLACE FUNCTION platform.principal_hidden(subject text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT CASE platform.verified_actor_kind()
    WHEN 'platform_admin' THEN false
    WHEN 'platform_owner' THEN false
    ELSE subject IS DISTINCT FROM platform.actor_ref()
      AND EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id = subject AND g.revoked_at IS NULL) END
$$;
--> statement-breakpoint
CREATE OR REPLACE VIEW platform.v_role_grants WITH (security_barrier = true) AS
  SELECT g.user_id, g.role_code, coalesce(nullif(trim(r.display_name), ''), r.code) AS display_name, r.level, g.granted_at
  FROM platform.role_grants g JOIN platform.roles r ON r.code = g.role_code
  WHERE g.revoked_at IS NULL
    AND (platform.verified_actor_kind() IN ('platform_admin', 'platform_owner')
      OR (platform.verified_actor_kind() = 'super_admin' AND g.user_id = platform.actor_ref()));
--> statement-breakpoint
CREATE OR REPLACE VIEW platform.v_tenant_ownership WITH (security_barrier = true) AS
  SELECT o.tenant_id, o.owner_user_id, o.assigned_at
  FROM platform.tenant_ownership o
  WHERE platform.tenant_in_scope(o.tenant_id);
--> statement-breakpoint
CREATE OR REPLACE VIEW platform.v_audit_events WITH (security_barrier = true) AS
  SELECT e.id, e.actor_kind, e.actor_ref, e.action, e.target_type, e.target_id, e.reason, e.detail, e.created_at
  FROM platform.audit_events e
  WHERE platform.verified_actor_kind() = 'platform_admin'
    OR (platform.verified_actor_kind() = 'platform_owner' AND e.actor_kind <> 'platform_admin')
    OR (platform.verified_actor_kind() = 'super_admin' AND e.actor_kind <> 'platform_admin' AND (
      (e.actor_kind = 'super_admin' AND e.actor_ref = platform.actor_ref())
      OR EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.owner_user_id = platform.actor_ref()
        AND o.tenant_id::text IN (e.detail ->> 'tenantId', CASE WHEN e.target_type = 'tenant' THEN e.target_id END))));
--> statement-breakpoint
-- Idempotency replay lookup for the verified actor only.
CREATE OR REPLACE FUNCTION platform.prior_fingerprint(key text) RETURNS TABLE (request_fingerprint text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT e.request_fingerprint FROM platform.audit_events e
  WHERE e.actor_kind = platform.verified_actor_kind() AND e.actor_ref = platform.actor_ref() AND e.idempotency_key = key
  LIMIT 1
$$;
--> statement-breakpoint
-- A new tenant is owned by the super admin who created it (same transaction); otherwise held by the owner(s).
CREATE OR REPLACE FUNCTION platform.tenant_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
DECLARE kind text := platform.verified_actor_kind();
BEGIN
  INSERT INTO platform.tenant_ownership (tenant_id, owner_user_id, assigned_by_kind, assigned_by_ref)
  VALUES (NEW.id, CASE WHEN kind = 'super_admin' THEN platform.actor_ref() END,
    coalesce(kind, 'system'), coalesce(CASE WHEN kind IS NOT NULL THEN platform.actor_ref() END, 'tenant-insert'))
  ON CONFLICT (tenant_id) DO NOTHING;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_tenant_created ON public.tenants;
--> statement-breakpoint
CREATE TRIGGER platform_tenant_created AFTER INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION platform.tenant_created();
--> statement-breakpoint
-- An owner, when set, must hold an active super_admin grant.
CREATE OR REPLACE FUNCTION platform.check_tenant_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
BEGIN
  IF NEW.owner_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM platform.role_grants g
      WHERE g.user_id = NEW.owner_user_id AND g.role_code = 'super_admin' AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'OWNER_NOT_SUPER_ADMIN' USING ERRCODE = 'P0409';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_tenant_ownership_check ON platform.tenant_ownership;
--> statement-breakpoint
CREATE TRIGGER platform_tenant_ownership_check BEFORE INSERT OR UPDATE ON platform.tenant_ownership
  FOR EACH ROW EXECUTE FUNCTION platform.check_tenant_owner();
--> statement-breakpoint
-- D1: every existing tenant starts unassigned (visible to the platform owner and the supreme admin only).
DO $$ BEGIN
  PERFORM set_config('app.platform_admin', 'true', true);
  INSERT INTO platform.tenant_ownership (tenant_id, owner_user_id, assigned_by_kind, assigned_by_ref)
  SELECT t.id, NULL, 'script', 'migration-0055' FROM public.tenants t
  ON CONFLICT (tenant_id) DO NOTHING;
END $$;
--> statement-breakpoint
-- Grant a platform role. Delegation: the grantee's level must be strictly below the grantor's (supreme 0 < owner 10 <
-- super admin 20), so only the supreme admin creates platform owners (D2); never on oneself; one role per user.
CREATE OR REPLACE FUNCTION platform.grant_role(subject text, role text, key text, fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE
  kind text := platform.verified_actor_kind();
  ref text := platform.actor_ref();
  prior text;
  changed integer;
BEGIN
  IF kind IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  IF key IS NOT NULL THEN
    SELECT e.request_fingerprint INTO prior FROM platform.audit_events e
      WHERE e.actor_kind = kind AND e.actor_ref = ref AND e.idempotency_key = key;
    IF FOUND THEN
      IF prior IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING ERRCODE = 'P0409'; END IF;
      RETURN false;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.roles r WHERE r.code = role AND r.level > platform.level_of(kind)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403';
  END IF;
  IF subject = ref THEN RAISE EXCEPTION 'SELF_GRANT' USING ERRCODE = 'P0403'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."user" u WHERE u.id = subject AND u.status = 'active') THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0404';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id = subject AND g.revoked_at IS NULL AND g.role_code <> role) THEN
    RAISE EXCEPTION 'HAS_OTHER_ROLE' USING ERRCODE = 'P0409';
  END IF;
  INSERT INTO platform.role_grants AS g (user_id, role_code, granted_at, granted_by_operator_id, granted_by_user_id)
  VALUES (subject, role, now(), CASE WHEN kind = 'platform_admin' THEN ref::uuid END, CASE WHEN kind <> 'platform_admin' THEN ref END)
  ON CONFLICT (user_id, role_code) DO UPDATE
    SET granted_at = now(), granted_by_operator_id = EXCLUDED.granted_by_operator_id, granted_by_user_id = EXCLUDED.granted_by_user_id,
        revoked_at = NULL, revoked_by_operator_id = NULL, revoked_by_user_id = NULL
    WHERE g.revoked_at IS NOT NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed > 0 THEN
    INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail, idempotency_key, request_fingerprint)
    VALUES (kind, ref, CASE role WHEN 'platform_owner' THEN 'platform.owner_grant' ELSE 'platform.super_admin_grant' END,
      'user', subject, jsonb_build_object('roleCode', role), key, fingerprint);
  END IF;
  RETURN changed > 0;
END $$;
--> statement-breakpoint
-- Revoke a platform role. Same delegation rule; never the last platform owner (advisory lock); a super admin that
-- still owns tenants needs `reassign` (owner NULL = back to the platform owner, or another super admin).
CREATE OR REPLACE FUNCTION platform.revoke_role(subject text, role text, reassign boolean, reassign_to text, key text, fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE
  kind text := platform.verified_actor_kind();
  ref text := platform.actor_ref();
  prior text;
  changed integer;
BEGIN
  IF kind IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  IF key IS NOT NULL THEN
    SELECT e.request_fingerprint INTO prior FROM platform.audit_events e
      WHERE e.actor_kind = kind AND e.actor_ref = ref AND e.idempotency_key = key;
    IF FOUND THEN
      IF prior IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING ERRCODE = 'P0409'; END IF;
      RETURN false;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.roles r WHERE r.code = role AND r.level > platform.level_of(kind)) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403';
  END IF;
  IF subject = ref THEN RAISE EXCEPTION 'SELF_GRANT' USING ERRCODE = 'P0403'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('platform.role_grants'));
  IF NOT EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id = subject AND g.role_code = role AND g.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0404';
  END IF;
  IF role = 'platform_owner' AND (SELECT count(*) FROM platform.role_grants g WHERE g.role_code = 'platform_owner' AND g.revoked_at IS NULL) <= 1 THEN
    RAISE EXCEPTION 'LAST_OWNER' USING ERRCODE = 'P0409';
  END IF;
  IF role = 'super_admin' AND EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.owner_user_id = subject) THEN
    IF NOT reassign THEN RAISE EXCEPTION 'OWNS_TENANTS' USING ERRCODE = 'P0409'; END IF;
    IF reassign_to = subject THEN RAISE EXCEPTION 'OWNS_TENANTS' USING ERRCODE = 'P0409'; END IF;
    UPDATE platform.tenant_ownership SET owner_user_id = reassign_to, assigned_at = now(), assigned_by_kind = kind, assigned_by_ref = ref
      WHERE owner_user_id = subject;
  END IF;
  UPDATE platform.role_grants SET revoked_at = now(),
    revoked_by_operator_id = CASE WHEN kind = 'platform_admin' THEN ref::uuid END,
    revoked_by_user_id = CASE WHEN kind <> 'platform_admin' THEN ref END
    WHERE user_id = subject AND role_code = role AND revoked_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail, idempotency_key, request_fingerprint)
  VALUES (kind, ref, CASE role WHEN 'platform_owner' THEN 'platform.owner_revoke' ELSE 'platform.super_admin_revoke' END,
    'user', subject, jsonb_build_object('roleCode', role, 'reassignTo', reassign_to), key, fingerprint);
  RETURN changed > 0;
END $$;
--> statement-breakpoint
-- Assign or transfer a tenant to a super admin (NULL = held by the platform owner). Supreme and platform owner only.
CREATE OR REPLACE FUNCTION platform.assign_tenant_owner(tenant uuid, owner text, key text, fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE
  kind text := platform.verified_actor_kind();
  ref text := platform.actor_ref();
  prior text;
  changed integer;
BEGIN
  IF kind IS NULL OR kind NOT IN ('platform_admin', 'platform_owner') THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  IF key IS NOT NULL THEN
    SELECT e.request_fingerprint INTO prior FROM platform.audit_events e
      WHERE e.actor_kind = kind AND e.actor_ref = ref AND e.idempotency_key = key;
    IF FOUND THEN
      IF prior IS DISTINCT FROM fingerprint THEN RAISE EXCEPTION 'IDEMPOTENCY_KEY_REUSED' USING ERRCODE = 'P0409'; END IF;
      RETURN false;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.tenant_ownership x WHERE x.tenant_id = tenant) THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0404';
  END IF;
  UPDATE platform.tenant_ownership SET owner_user_id = owner, assigned_at = now(), assigned_by_kind = kind, assigned_by_ref = ref
    WHERE tenant_id = tenant AND owner_user_id IS DISTINCT FROM owner;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed > 0 THEN
    INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail, idempotency_key, request_fingerprint)
    VALUES (kind, ref, 'platform.tenant_owner_assign', 'tenant', tenant::text, jsonb_build_object('tenantId', tenant, 'ownerUserId', owner), key, fingerprint);
  END IF;
  RETURN changed > 0;
END $$;
--> statement-breakpoint
REVOKE ALL ON platform.tenant_ownership, platform.principal_mfa, platform.principal_mfa_sessions FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON platform.v_role_grants, platform.v_tenant_ownership, platform.v_audit_events FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION platform.verified_actor_kind(), platform.tenant_in_scope(uuid), platform.active_role_of(text),
  platform.principal_hidden(text), platform.prior_fingerprint(text), platform.grant_role(text, text, text, text),
  platform.revoke_role(text, text, boolean, text, text, text), platform.assign_tenant_owner(uuid, text, text, text),
  platform.tenant_created(), platform.check_tenant_owner() FROM PUBLIC;
--> statement-breakpoint
-- app_runtime grants are set once, in 0057 (proof-bound definer functions); here only access is removed.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE ALL ON platform.role_grants FROM app_runtime;
    REVOKE ALL ON platform.tenant_ownership FROM app_runtime;
    REVOKE ALL ON platform.audit_events FROM app_runtime;
    REVOKE ALL ON platform.principal_mfa, platform.principal_mfa_sessions FROM app_runtime;
  END IF;
END $$;

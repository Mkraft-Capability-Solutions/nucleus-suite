-- 0070: L3 platform role `saas_admin` (ADR NEW_0018, amendment "L3 saas_admin"). Expand-only and re-runnable; requires 0055 and 0057.
--
-- Hierarchy: L0 break-glass operator (0) -> L1 platform_owner (10) -> L2 super_admin (20) -> L3 saas_admin (30).
-- * platform.roles gets `saas_admin` (level 30). Levels are compared only between platform roles.
-- * platform.role_grants.scope_tenant_id: an optional company scope, allowed only on a saas_admin grant. NULL = every
--   company; set = that company only. A super admin may grant saas_admin only scoped to a company it owns.
-- * The actor-kind checks on platform.audit_events and platform.tenant_ownership accept `saas_admin` (NOT VALID, then
--   VALIDATE: no audit row is touched; audit triggers stay enabled).
-- * platform.tenant_in_scope, platform.level_of and the scoped views learn the new kind.
-- * platform.grant_role_scoped / platform.revoke_role_reasoned are the single implementation of grant and revoke (with
--   company scope and reason); the 0055 signatures delegate to them, so every existing caller keeps working.
-- Reversal: revoke every active saas_admin grant, restore the 0055/0057 bodies of the replaced functions and views,
-- DROP the two new functions, the scope column and its constraints, and the saas_admin row (only when no grant uses it).

INSERT INTO platform.roles (code, display_name, level) VALUES ('saas_admin', 'SaaS admin', 30)
  ON CONFLICT (code) DO UPDATE SET level = EXCLUDED.level, display_name = coalesce(platform.roles.display_name, EXCLUDED.display_name);
--> statement-breakpoint
ALTER TABLE platform.role_grants ADD COLUMN IF NOT EXISTS scope_tenant_id uuid;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_role_grants_scope_tenant_fk' AND conrelid = 'platform.role_grants'::regclass) THEN
    ALTER TABLE platform.role_grants ADD CONSTRAINT platform_role_grants_scope_tenant_fk
      FOREIGN KEY (scope_tenant_id) REFERENCES public.tenants(id) ON DELETE CASCADE NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_role_grants_scope_role_check' AND conrelid = 'platform.role_grants'::regclass) THEN
    ALTER TABLE platform.role_grants ADD CONSTRAINT platform_role_grants_scope_role_check
      CHECK (scope_tenant_id IS NULL OR role_code = 'saas_admin') NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE platform.role_grants VALIDATE CONSTRAINT platform_role_grants_scope_tenant_fk;
--> statement-breakpoint
ALTER TABLE platform.role_grants VALIDATE CONSTRAINT platform_role_grants_scope_role_check;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_role_grants_scope_idx ON platform.role_grants (scope_tenant_id) WHERE scope_tenant_id IS NOT NULL AND revoked_at IS NULL;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_audit_events_actor_kind_check_v2' AND conrelid = 'platform.audit_events'::regclass) THEN
    ALTER TABLE platform.audit_events ADD CONSTRAINT platform_audit_events_actor_kind_check_v2
      CHECK (actor_kind IN ('platform_admin', 'platform_owner', 'super_admin', 'saas_admin', 'script')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE platform.audit_events VALIDATE CONSTRAINT platform_audit_events_actor_kind_check_v2;
--> statement-breakpoint
ALTER TABLE platform.audit_events DROP CONSTRAINT IF EXISTS platform_audit_events_actor_kind_check;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_tenant_ownership_assigned_by_kind_check_v2' AND conrelid = 'platform.tenant_ownership'::regclass) THEN
    ALTER TABLE platform.tenant_ownership ADD CONSTRAINT platform_tenant_ownership_assigned_by_kind_check_v2
      CHECK (assigned_by_kind IN ('platform_admin', 'platform_owner', 'super_admin', 'saas_admin', 'script', 'system')) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE platform.tenant_ownership VALIDATE CONSTRAINT platform_tenant_ownership_assigned_by_kind_check_v2;
--> statement-breakpoint
ALTER TABLE platform.tenant_ownership DROP CONSTRAINT IF EXISTS tenant_ownership_assigned_by_kind_check;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.level_of(kind text) RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE kind WHEN 'platform_admin' THEN 0 WHEN 'platform_owner' THEN 10 WHEN 'super_admin' THEN 20 WHEN 'saas_admin' THEN 30 ELSE NULL END
$$;
--> statement-breakpoint
-- A saas_admin's company scope: NULL scope = every company, otherwise exactly that company.
CREATE OR REPLACE FUNCTION platform.tenant_in_scope(candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT CASE platform.verified_actor_kind()
    WHEN 'platform_admin' THEN true
    WHEN 'platform_owner' THEN true
    WHEN 'script' THEN true
    WHEN 'super_admin' THEN EXISTS (SELECT 1 FROM platform.tenant_ownership o
      WHERE o.tenant_id = candidate AND o.owner_user_id = platform.actor_ref())
    WHEN 'saas_admin' THEN EXISTS (SELECT 1 FROM platform.role_grants g
      WHERE g.user_id = platform.actor_ref() AND g.role_code = 'saas_admin' AND g.revoked_at IS NULL
        AND (g.scope_tenant_id IS NULL OR g.scope_tenant_id = candidate))
    ELSE false END
$$;
--> statement-breakpoint
-- Grants: owner and supreme see all; a super admin sees itself and the saas admins scoped to companies it owns; a saas
-- admin sees itself. scope_tenant_id is appended (CREATE OR REPLACE VIEW only allows new trailing columns).
CREATE OR REPLACE VIEW platform.v_role_grants WITH (security_barrier = true) AS
  SELECT g.user_id, g.role_code, coalesce(nullif(trim(r.display_name), ''), r.code) AS display_name, r.level, g.granted_at, g.scope_tenant_id
  FROM platform.role_grants g JOIN platform.roles r ON r.code = g.role_code
  WHERE g.revoked_at IS NULL
    AND (platform.verified_actor_kind() IN ('platform_admin', 'platform_owner')
      OR (platform.verified_actor_kind() IN ('super_admin', 'saas_admin') AND g.user_id = platform.actor_ref())
      OR (platform.verified_actor_kind() = 'super_admin' AND g.role_code = 'saas_admin' AND g.scope_tenant_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.tenant_id = g.scope_tenant_id AND o.owner_user_id = platform.actor_ref())));
--> statement-breakpoint
-- D7 kept: supreme rows only for the supreme admin. A saas admin sees its own rows and company rows inside its scope.
CREATE OR REPLACE VIEW platform.v_audit_events WITH (security_barrier = true) AS
  SELECT e.id, e.actor_kind, e.actor_ref, e.action, e.target_type, e.target_id, e.reason, e.detail, e.created_at
  FROM platform.audit_events e
  WHERE platform.verified_actor_kind() = 'platform_admin'
    OR (platform.verified_actor_kind() = 'platform_owner' AND e.actor_kind <> 'platform_admin')
    OR (platform.verified_actor_kind() = 'super_admin' AND e.actor_kind <> 'platform_admin' AND (
      (e.actor_kind = 'super_admin' AND e.actor_ref = platform.actor_ref())
      OR EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.owner_user_id = platform.actor_ref()
        AND o.tenant_id::text IN (e.detail ->> 'tenantId', CASE WHEN e.target_type = 'tenant' THEN e.target_id END))))
    OR (platform.verified_actor_kind() = 'saas_admin' AND e.actor_kind <> 'platform_admin' AND (
      (e.actor_kind = 'saas_admin' AND e.actor_ref = platform.actor_ref())
      OR ((e.detail ? 'tenantId' OR e.target_type = 'tenant') AND EXISTS (SELECT 1 FROM platform.role_grants g
        WHERE g.user_id = platform.actor_ref() AND g.role_code = 'saas_admin' AND g.revoked_at IS NULL
          AND (g.scope_tenant_id IS NULL
            OR g.scope_tenant_id::text IN (e.detail ->> 'tenantId', CASE WHEN e.target_type = 'tenant' THEN e.target_id END))))));
--> statement-breakpoint
-- Grant with an optional company scope and a reason. Delegation as 0055 (strictly lower level, no self-grant, one role
-- per user) plus: a scope only on saas_admin; a super admin must scope the saas admin to a company it owns.
CREATE OR REPLACE FUNCTION platform.grant_role_scoped(subject text, role text, scope_tenant uuid, reason text, key text, fingerprint text) RETURNS boolean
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
  IF scope_tenant IS NOT NULL AND role <> 'saas_admin' THEN RAISE EXCEPTION 'SCOPE_INVALID' USING ERRCODE = 'P0422'; END IF;
  IF scope_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.tenant_id = scope_tenant) THEN
    RAISE EXCEPTION 'SCOPE_INVALID' USING ERRCODE = 'P0422';
  END IF;
  IF kind = 'super_admin' AND (scope_tenant IS NULL OR NOT EXISTS (SELECT 1 FROM platform.tenant_ownership o
      WHERE o.tenant_id = scope_tenant AND o.owner_user_id = ref)) THEN
    RAISE EXCEPTION 'SCOPE_REQUIRED' USING ERRCODE = 'P0422';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."user" u WHERE u.id = subject AND u.status = 'active') THEN
    RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0404';
  END IF;
  IF EXISTS (SELECT 1 FROM platform.role_grants g WHERE g.user_id = subject AND g.revoked_at IS NULL AND g.role_code <> role) THEN
    RAISE EXCEPTION 'HAS_OTHER_ROLE' USING ERRCODE = 'P0409';
  END IF;
  INSERT INTO platform.role_grants AS g (user_id, role_code, granted_at, granted_by_operator_id, granted_by_user_id, scope_tenant_id)
  VALUES (subject, role, now(), CASE WHEN kind = 'platform_admin' THEN ref::uuid END, CASE WHEN kind <> 'platform_admin' THEN ref END, scope_tenant)
  ON CONFLICT (user_id, role_code) DO UPDATE
    SET granted_at = now(), granted_by_operator_id = EXCLUDED.granted_by_operator_id, granted_by_user_id = EXCLUDED.granted_by_user_id,
        revoked_at = NULL, revoked_by_operator_id = NULL, revoked_by_user_id = NULL, scope_tenant_id = EXCLUDED.scope_tenant_id
    WHERE g.revoked_at IS NOT NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed > 0 THEN
    INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, reason, detail, idempotency_key, request_fingerprint)
    VALUES (kind, ref, CASE role WHEN 'platform_owner' THEN 'platform.owner_grant' WHEN 'saas_admin' THEN 'platform.saas_admin_grant' ELSE 'platform.super_admin_grant' END,
      'user', subject, reason,
      jsonb_strip_nulls(jsonb_build_object('roleCode', role, 'scopeTenantId', scope_tenant, 'tenantId', scope_tenant)), key, fingerprint);
  END IF;
  RETURN changed > 0;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.grant_role(subject text, role text, key text, fingerprint text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT platform.grant_role_scoped(subject, role, NULL::uuid, NULL::text, key, fingerprint)
$$;
--> statement-breakpoint
-- Revoke with a reason. As 0055, plus: a super admin revokes only saas admins scoped to a company it owns (others are
-- NOT_FOUND, indistinguishable from "no such grant").
CREATE OR REPLACE FUNCTION platform.revoke_role_reasoned(subject text, role text, reassign boolean, reassign_to text, reason text, key text, fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE
  kind text := platform.verified_actor_kind();
  ref text := platform.actor_ref();
  prior text;
  changed integer;
  scope uuid;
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
  SELECT g.scope_tenant_id INTO scope FROM platform.role_grants g WHERE g.user_id = subject AND g.role_code = role AND g.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = 'P0404'; END IF;
  IF kind = 'super_admin' AND (scope IS NULL OR NOT EXISTS (SELECT 1 FROM platform.tenant_ownership o
      WHERE o.tenant_id = scope AND o.owner_user_id = ref)) THEN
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
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, reason, detail, idempotency_key, request_fingerprint)
  VALUES (kind, ref, CASE role WHEN 'platform_owner' THEN 'platform.owner_revoke' WHEN 'saas_admin' THEN 'platform.saas_admin_revoke' ELSE 'platform.super_admin_revoke' END,
    'user', subject, reason,
    jsonb_strip_nulls(jsonb_build_object('roleCode', role, 'reassignTo', reassign_to, 'scopeTenantId', scope, 'tenantId', scope)), key, fingerprint);
  RETURN changed > 0;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.revoke_role(subject text, role text, reassign boolean, reassign_to text, key text, fingerprint text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT platform.revoke_role_reasoned(subject, role, reassign, reassign_to, NULL::text, key, fingerprint)
$$;
--> statement-breakpoint
-- Definer ownership and grants for the new functions (the replaced ones keep their owner and grants).
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['platform.grant_role_scoped(text, text, uuid, text, text, text)', 'platform.revoke_role_reasoned(text, text, boolean, text, text, text, text)',
    'platform.grant_role(text, text, text, text)', 'platform.revoke_role(text, text, boolean, text, text, text)', 'platform.level_of(text)', 'platform.tenant_in_scope(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO platform_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  ALTER VIEW platform.v_role_grants OWNER TO platform_definer;
  ALTER VIEW platform.v_audit_events OWNER TO platform_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION platform.grant_role_scoped(text, text, uuid, text, text, text),
      platform.revoke_role_reasoned(text, text, boolean, text, text, text, text),
      platform.grant_role(text, text, text, text), platform.revoke_role(text, text, boolean, text, text, text),
      platform.tenant_in_scope(uuid) TO app_runtime;
    GRANT SELECT ON platform.v_role_grants, platform.v_audit_events TO app_runtime;
  END IF;
END $$;

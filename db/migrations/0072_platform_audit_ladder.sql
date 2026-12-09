-- 0072: Platform audit visibility follows the role ladder (ADR NEW_0018, amendment "L3 saas_admin"). Re-runnable; requires 0070.
--
-- L0 break-glass -> L1 platform_owner -> L2 super_admin -> L3 saas_admin. A level sees its own rows and the rows of the
-- levels BELOW it, never the rows of a level above (owner directive 2026-11-29):
-- * platform_admin: every row.
-- * platform_owner: every row except the break-glass operator's (D7, unchanged).
-- * super_admin:    its own rows, plus saas_admin rows on companies it owns or by saas admins scoped to such a company.
--                   Platform-owner, break-glass, script and sibling super-admin rows are hidden (0070 showed owner and
--                   script rows that touched its companies; that is withdrawn here).
-- * saas_admin:     its own rows only (nothing ranks below it on the platform ladder).
-- Reversal: re-create the 0070 body of platform.v_audit_events.

CREATE OR REPLACE VIEW platform.v_audit_events WITH (security_barrier = true) AS
  SELECT e.id, e.actor_kind, e.actor_ref, e.action, e.target_type, e.target_id, e.reason, e.detail, e.created_at
  FROM platform.audit_events e
  WHERE platform.verified_actor_kind() = 'platform_admin'
    OR (platform.verified_actor_kind() = 'platform_owner' AND e.actor_kind <> 'platform_admin')
    OR (platform.verified_actor_kind() = 'super_admin' AND (
      (e.actor_kind = 'super_admin' AND e.actor_ref = platform.actor_ref())
      OR (e.actor_kind = 'saas_admin' AND (
        EXISTS (SELECT 1 FROM platform.tenant_ownership o WHERE o.owner_user_id = platform.actor_ref()
          AND o.tenant_id::text IN (e.detail ->> 'tenantId', CASE WHEN e.target_type = 'tenant' THEN e.target_id END))
        OR EXISTS (SELECT 1 FROM platform.role_grants g JOIN platform.tenant_ownership o ON o.tenant_id = g.scope_tenant_id
          WHERE g.user_id = e.actor_ref AND g.role_code = 'saas_admin' AND o.owner_user_id = platform.actor_ref())))))
    OR (platform.verified_actor_kind() = 'saas_admin' AND e.actor_kind = 'saas_admin' AND e.actor_ref = platform.actor_ref());
--> statement-breakpoint
ALTER VIEW platform.v_audit_events OWNER TO platform_definer;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT ON platform.v_audit_events TO app_runtime;
  END IF;
END $$;

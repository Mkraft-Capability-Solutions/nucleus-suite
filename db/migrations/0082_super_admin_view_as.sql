-- Owner directive 2026-12-09: the footer "Design preview · view as" switch (migration 0078) is available to the company
-- demo login AND to the platform super admin. The super admin may view as any member of a company where they hold an
-- active membership (owner or member) — never of a company they do not belong to. The database still decides every
-- switch: the caller qualifies when it holds a persona_switch_grants row in that company (demo login) or an active
-- platform super_admin role grant (platform.role_grants, revoked_at IS NULL) plus an active membership there.
--
-- Also fixes the options list for a platform account: its own membership is now offered as the "self" row (needed to
-- switch back); other platform-level accounts stay excluded as targets.
-- Expand-only (CREATE OR REPLACE of two functions; signatures, grants and return types unchanged).
-- Reverse: re-run the two CREATE OR REPLACE FUNCTION statements of 0078_demo_persona_switch.sql.
CREATE OR REPLACE FUNCTION app.persona_view_target(real_user_id text, target_membership_id uuid)
RETURNS TABLE (user_id text, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT target.user_id, target.tenant_id
  FROM public.memberships target
  JOIN public.tenants t ON t.id = target.tenant_id AND t.status = 'active'
  JOIN public.memberships self ON self.tenant_id = target.tenant_id AND self.user_id = real_user_id AND self.status = 'active'
  WHERE target.id = target_membership_id AND target.status = 'active' AND target.user_id <> real_user_id
    AND (
      EXISTS (SELECT 1 FROM app.persona_switch_grants g WHERE g.membership_id = self.id AND g.tenant_id = self.tenant_id)
      OR EXISTS (SELECT 1 FROM platform.role_grants pg WHERE pg.user_id = real_user_id AND pg.role_code = 'super_admin' AND pg.revoked_at IS NULL)
    )
    -- Another platform-level account is never a view-as target.
    AND NOT EXISTS (SELECT 1 FROM platform.role_grants other WHERE other.user_id = target.user_id AND other.revoked_at IS NULL)
  LIMIT 1
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.persona_view_options(real_user_id text, candidate_tenant_id uuid)
RETURNS TABLE (membership_id uuid, user_name text, user_email text, role_names text[], is_self boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, u.name, u.email,
         coalesce(array_agg(DISTINCT r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}'),
         m.user_id = real_user_id
  FROM public.memberships self
  JOIN public.tenants t ON t.id = self.tenant_id AND t.status = 'active'
  JOIN public.memberships m ON m.tenant_id = self.tenant_id AND m.status = 'active'
  JOIN public."user" u ON u.id = m.user_id
  LEFT JOIN public.membership_roles mr ON mr.membership_id = m.id AND mr.tenant_id = m.tenant_id
    AND mr.revoked_at IS NULL AND mr.valid_from <= now() AND (mr.valid_to IS NULL OR mr.valid_to > now())
  LEFT JOIN public.roles r ON r.id = mr.role_id AND r.tenant_id = m.tenant_id AND r.status = 'active'
  WHERE self.user_id = real_user_id AND self.status = 'active' AND self.tenant_id = candidate_tenant_id
    AND (
      EXISTS (SELECT 1 FROM app.persona_switch_grants g WHERE g.membership_id = self.id AND g.tenant_id = self.tenant_id)
      OR EXISTS (SELECT 1 FROM platform.role_grants pg WHERE pg.user_id = real_user_id AND pg.role_code = 'super_admin' AND pg.revoked_at IS NULL)
    )
    -- Only company logins (and the caller itself): other platform-level accounts are never offered.
    AND (m.user_id = real_user_id OR NOT EXISTS (SELECT 1 FROM platform.role_grants pg WHERE pg.user_id = m.user_id AND pg.revoked_at IS NULL))
  GROUP BY m.id, u.name, u.email, m.user_id
  ORDER BY (m.user_id = real_user_id) DESC, u.name
$$;

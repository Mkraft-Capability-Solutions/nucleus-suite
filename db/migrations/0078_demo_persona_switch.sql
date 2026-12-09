-- Owner directive 2026-12-08: the demo login of each company ("demo@<company domain>") can view the product as any other
-- member of the same company ("Design preview · view as"), without signing in as each user. Nobody else can.
--
-- * app.persona_switch_grants: which memberships may switch. Written only by the provisioning script under the owner role
--   (scripts/admin/demo-persona-grants.ts). app_runtime has no privilege on it, so no API or admin screen can grant it.
-- * app.persona_view_target(): the only way the runtime learns the persona. It returns the target member's user id only
--   when the caller holds a grant in the target's company and both memberships and the company are active.
-- * app.persona_view_options(): the members the demo login may view as, same checks.
-- * audit_events.viewed_by_user_id: set by trigger from the transaction setting app.viewed_by (tenantTx), so every audit
--   row written while viewing as someone names the real demo user, whichever of the many writers inserted it.
-- Expand-only. Reverse: DROP TRIGGER audit_events_viewed_by ON public.audit_events; DROP FUNCTION
-- app.audit_events_viewed_by(), app.persona_view_options(text, uuid), app.persona_view_target(text, uuid);
-- ALTER TABLE public.audit_events DROP COLUMN viewed_by_user_id; DROP TABLE app.persona_switch_grants.
CREATE TABLE IF NOT EXISTS app.persona_switch_grants (
  membership_id uuid PRIMARY KEY REFERENCES public.memberships(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by text NOT NULL DEFAULT 'script'
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS persona_switch_grants_tenant_idx ON app.persona_switch_grants (tenant_id);
--> statement-breakpoint
-- RLS on with no policy: every non-owner role sees nothing. Not FORCEd, so the owner-defined functions below can read it.
ALTER TABLE app.persona_switch_grants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.persona_switch_grants FROM PUBLIC;
--> statement-breakpoint
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE ALL ON app.persona_switch_grants FROM app_runtime;
  END IF;
END $g$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.persona_view_target(real_user_id text, target_membership_id uuid)
RETURNS TABLE (user_id text, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT target.user_id, target.tenant_id
  FROM public.memberships target
  JOIN public.tenants t ON t.id = target.tenant_id AND t.status = 'active'
  JOIN public.memberships self ON self.tenant_id = target.tenant_id AND self.user_id = real_user_id AND self.status = 'active'
  JOIN app.persona_switch_grants g ON g.membership_id = self.id AND g.tenant_id = self.tenant_id
  WHERE target.id = target_membership_id AND target.status = 'active' AND target.user_id <> real_user_id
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
  JOIN app.persona_switch_grants g ON g.membership_id = self.id AND g.tenant_id = self.tenant_id
  JOIN public.tenants t ON t.id = self.tenant_id AND t.status = 'active'
  JOIN public.memberships m ON m.tenant_id = self.tenant_id AND m.status = 'active'
  JOIN public."user" u ON u.id = m.user_id
  LEFT JOIN public.membership_roles mr ON mr.membership_id = m.id AND mr.tenant_id = m.tenant_id
    AND mr.revoked_at IS NULL AND mr.valid_from <= now() AND (mr.valid_to IS NULL OR mr.valid_to > now())
  LEFT JOIN public.roles r ON r.id = mr.role_id AND r.tenant_id = m.tenant_id AND r.status = 'active'
  WHERE self.user_id = real_user_id AND self.status = 'active' AND self.tenant_id = candidate_tenant_id
    -- Only company logins: platform-level accounts that are members of every company are never offered.
    AND NOT EXISTS (SELECT 1 FROM platform.role_grants pg WHERE pg.user_id = m.user_id AND pg.revoked_at IS NULL)
  GROUP BY m.id, u.name, u.email, m.user_id
  ORDER BY (m.user_id = real_user_id) DESC, u.name
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.persona_view_target(text, uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.persona_view_options(text, uuid) FROM PUBLIC;
--> statement-breakpoint
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION app.persona_view_target(text, uuid) TO app_runtime;
    GRANT EXECUTE ON FUNCTION app.persona_view_options(text, uuid) TO app_runtime;
  END IF;
END $g$;
--> statement-breakpoint
ALTER TABLE public.audit_events ADD COLUMN IF NOT EXISTS viewed_by_user_id text;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.audit_events_viewed_by() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.viewed_by_user_id := nullif(current_setting('app.viewed_by', true), '');
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_events_viewed_by ON public.audit_events;
--> statement-breakpoint
CREATE TRIGGER audit_events_viewed_by BEFORE INSERT ON public.audit_events
  FOR EACH ROW EXECUTE FUNCTION app.audit_events_viewed_by();

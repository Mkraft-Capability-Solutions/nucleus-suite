-- 0054 Worker system authority without the platform-admin GUC.
-- The jobs worker (src/server/jobs/worker.ts) needs the tenant's first active owner membership before any member
-- session exists. Under app_runtime (NOBYPASSRLS) memberships are only visible to their own user, so the worker used
-- to set app.platform_admin for that read. This SECURITY DEFINER function returns exactly that one row and nothing else,
-- so the worker no longer needs cross-tenant reach. Expand-only. Reverse: DROP FUNCTION app.worker_system_membership(uuid).
CREATE OR REPLACE FUNCTION app.worker_system_membership(candidate_tenant_id uuid)
RETURNS TABLE (membership_id uuid, user_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.user_id
  FROM public.memberships m
  JOIN public.tenants t ON t.id = m.tenant_id AND t.status = 'active'
  JOIN public.membership_roles mr ON mr.membership_id = m.id AND mr.tenant_id = m.tenant_id
    AND mr.revoked_at IS NULL AND mr.valid_from <= now() AND (mr.valid_to IS NULL OR mr.valid_to > now())
  JOIN public.roles r ON r.id = mr.role_id AND r.tenant_id = m.tenant_id AND r.code = 'owner' AND r.status = 'active'
  WHERE m.tenant_id = candidate_tenant_id AND m.status = 'active'
  ORDER BY m.created_at ASC
  LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.worker_system_membership(uuid) FROM PUBLIC;
--> statement-breakpoint
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION app.worker_system_membership(uuid) TO app_runtime;
  END IF;
END $g$;

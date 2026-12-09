-- 0047 Row-level security on the remaining tenant tables (idempotent, expand-only).
-- Eight tables created by 0042 carry a tenant_id but no policy; tenant_configuration_values (the table whose name was
-- truncated in the audit) and project_workforce use a uuid tenant_id, the other seven a text tenant_id (legacy shape),
-- so they go through app.current_tenant_is_authorized_text(), which is NULL-safe for non-uuid values and only wraps the
-- existing app.current_tenant_is_authorized(uuid). Grants already match sibling tables (SELECT/INSERT/UPDATE/DELETE).
CREATE OR REPLACE FUNCTION app.current_tenant_is_authorized_text(candidate_tenant_id text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT app.current_tenant_is_authorized(
    CASE WHEN candidate_tenant_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN candidate_tenant_id::uuid END
  )
$$;
--> statement-breakpoint
DO $g$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION app.current_tenant_is_authorized_text(text) TO app_runtime;
  END IF;
END $g$;
--> statement-breakpoint
ALTER TABLE IF EXISTS contractor_workforce ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS contractor_workforce FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS contractor_workforce_isolate ON contractor_workforce;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.contractor_workforce') IS NOT NULL THEN
    CREATE POLICY contractor_workforce_isolate ON contractor_workforce
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS contractor_workforce_tenant_idx ON contractor_workforce (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS job_requisitions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS job_requisitions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS job_requisitions_isolate ON job_requisitions;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.job_requisitions') IS NOT NULL THEN
    CREATE POLICY job_requisitions_isolate ON job_requisitions
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS job_requisitions_tenant_idx ON job_requisitions (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS location_master ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS location_master FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS location_master_isolate ON location_master;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.location_master') IS NOT NULL THEN
    CREATE POLICY location_master_isolate ON location_master
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS location_master_tenant_idx ON location_master (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS performance_reviews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS performance_reviews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS performance_reviews_isolate ON performance_reviews;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.performance_reviews') IS NOT NULL THEN
    CREATE POLICY performance_reviews_isolate ON performance_reviews
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS performance_reviews_tenant_idx ON performance_reviews (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS roster_schedule ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS roster_schedule FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS roster_schedule_isolate ON roster_schedule;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.roster_schedule') IS NOT NULL THEN
    CREATE POLICY roster_schedule_isolate ON roster_schedule
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS roster_schedule_tenant_idx ON roster_schedule (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS shift_master ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS shift_master FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS shift_master_isolate ON shift_master;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.shift_master') IS NOT NULL THEN
    CREATE POLICY shift_master_isolate ON shift_master
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS shift_master_tenant_idx ON shift_master (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS statutory_register ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS statutory_register FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS statutory_register_isolate ON statutory_register;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.statutory_register') IS NOT NULL THEN
    CREATE POLICY statutory_register_isolate ON statutory_register
      USING ((SELECT app.current_tenant_is_authorized_text(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized_text(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS statutory_register_tenant_idx ON statutory_register (tenant_id, status);
--> statement-breakpoint
ALTER TABLE IF EXISTS project_workforce ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS project_workforce FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS project_workforce_isolate ON project_workforce;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.project_workforce') IS NOT NULL THEN
    CREATE POLICY project_workforce_isolate ON project_workforce
      USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
ALTER TABLE IF EXISTS tenant_configuration_values ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS tenant_configuration_values FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS tenant_configuration_values_isolate ON tenant_configuration_values;
--> statement-breakpoint
DO $p$ BEGIN
  IF to_regclass('public.tenant_configuration_values') IS NOT NULL THEN
    CREATE POLICY tenant_configuration_values_isolate ON tenant_configuration_values
      USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)));
  END IF;
END $p$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS project_workforce_tenant_status_idx ON project_workforce (tenant_id, status);

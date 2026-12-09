-- 0044: Dashboard read models (ADR NEW_0014). Expand-only: new tables, functions, triggers and indexes;
-- no existing column or row is changed, so it is safe to apply with the application running.
--
-- dash_snapshot   one precomputed payload per (tenant, dashboard, scope_key). scope_key is the
--                 authorisation slice the payload was computed for (see src/server/dashboards/snapshot-scope.ts):
--                 tenant-wide roles share a key hashed from their roles + permissions; managers and
--                 employees get a per-membership key. Field-level masking is applied when the payload is
--                 built for that slice, so a row never holds more than its slice may see.
-- dash_dirty      per-(tenant, dashboard) dirty mark written by statement-level AFTER triggers on the
--                 source tables (one row per tenant per statement, never per changed row).
-- A plain MATERIALIZED VIEW is deliberately not used: it refreshes the whole table and ignores RLS.
CREATE TABLE IF NOT EXISTS dash_snapshot (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dashboard text NOT NULL CHECK (dashboard IN ('people-command-centre', 'hr-operations-console', 'manager-cockpit', 'employee-home')),
  scope_key text NOT NULL,
  payload jsonb NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dashboard, scope_key)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS dash_dirty (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  dashboard text NOT NULL,
  dirty_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dashboard)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS dash_dirty_dirty_at_idx ON dash_dirty (dirty_at);
--> statement-breakpoint
ALTER TABLE dash_snapshot ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dash_snapshot FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dash_dirty ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE dash_dirty FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'dash_snapshot' AND policyname = 'dash_snapshot_tenant') THEN
    CREATE POLICY dash_snapshot_tenant ON dash_snapshot FOR ALL
      USING (app.current_tenant_is_authorized(tenant_id))
      WITH CHECK (app.current_tenant_is_authorized(tenant_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'dash_dirty' AND policyname = 'dash_dirty_tenant') THEN
    CREATE POLICY dash_dirty_tenant ON dash_dirty FOR ALL
      USING (app.current_tenant_is_authorized(tenant_id))
      WITH CHECK (app.current_tenant_is_authorized(tenant_id));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE dash_snapshot TO app_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE dash_dirty TO app_runtime;
  END IF;
END $$;
--> statement-breakpoint
-- Marks every dashboard of each affected tenant dirty. SECURITY DEFINER so a write by app_runtime in
-- tenant A can mark A dirty without a dash_dirty policy check failing; it only ever writes tenant ids
-- taken from the rows the statement itself changed.
CREATE OR REPLACE FUNCTION dash_mark_dirty() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO dash_dirty (tenant_id, dashboard, dirty_at)
      SELECT DISTINCT o.tenant_id, d.dashboard, now()
      FROM old_rows o
      CROSS JOIN (VALUES ('people-command-centre'), ('hr-operations-console'), ('manager-cockpit'), ('employee-home')) AS d(dashboard)
      WHERE o.tenant_id IS NOT NULL
    ON CONFLICT (tenant_id, dashboard) DO UPDATE SET dirty_at = excluded.dirty_at;
  ELSE
    INSERT INTO dash_dirty (tenant_id, dashboard, dirty_at)
      SELECT DISTINCT n.tenant_id, d.dashboard, now()
      FROM new_rows n
      CROSS JOIN (VALUES ('people-command-centre'), ('hr-operations-console'), ('manager-cockpit'), ('employee-home')) AS d(dashboard)
      WHERE n.tenant_id IS NOT NULL
    ON CONFLICT (tenant_id, dashboard) DO UPDATE SET dirty_at = excluded.dirty_at;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Statement-level triggers (with transition tables, one per event as PostgreSQL requires) on every
-- dashboard source table that exists and carries tenant_id.
DO $$
DECLARE
  source_table text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY[
    'employees', 'memberships', 'membership_roles', 'departments', 'employee_assignments', 'employee_entity_assignments',
    'leave_requests', 'attendance_days', 'attendance_punches', 'attendance_regularizations', 'attendance_exceptions',
    'payroll_runs', 'payslips', 'requisitions', 'job_requisitions', 'candidates', 'applications', 'offers',
    'onboarding_instances', 'offboarding_cases', 'approvals', 'workflow_instances', 'step_instances',
    'employee_documents', 'document_expiries', 'announcements', 'learning_completions', 'enrollments',
    'objectives', 'key_results', 'employee_loans', 'salary_advances', 'compliance_calendar_items'
  ]::text[] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = source_table AND column_name = 'tenant_id'
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', source_table || '_dash_ins', source_table);
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', source_table || '_dash_upd', source_table);
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', source_table || '_dash_del', source_table);
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT ON public.%I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION dash_mark_dirty()', source_table || '_dash_ins', source_table);
      EXECUTE format('CREATE TRIGGER %I AFTER UPDATE ON public.%I REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION dash_mark_dirty()', source_table || '_dash_upd', source_table);
      EXECUTE format('CREATE TRIGGER %I AFTER DELETE ON public.%I REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION dash_mark_dirty()', source_table || '_dash_del', source_table);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- Debounced refresher (called by the internal job endpoint): for tenants marked dirty at least
-- `debounce` ago, drop the snapshots older than the mark (the next read recomputes them under the
-- caller's own access) and clear the mark. Returns the number of tenant/dashboard pairs processed.
-- SECURITY DEFINER because it runs across tenants without a tenant context; it reads and deletes only.
CREATE OR REPLACE FUNCTION dash_refresh_dirty(debounce interval) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  processed integer;
BEGIN
  WITH due AS (
    DELETE FROM dash_dirty WHERE dirty_at <= now() - debounce
    RETURNING tenant_id, dashboard, dirty_at
  ), dropped AS (
    DELETE FROM dash_snapshot s USING due
    WHERE s.tenant_id = due.tenant_id AND s.dashboard = due.dashboard AND s.refreshed_at < due.dirty_at
    RETURNING 1
  ), expired AS (
    -- scope_key carries the day; rows from earlier days are never read again.
    DELETE FROM dash_snapshot WHERE refreshed_at < now() - interval '2 days'
    RETURNING 1
  )
  SELECT count(*) INTO processed FROM due;
  RETURN processed;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION dash_refresh_dirty(interval) TO app_runtime;
  END IF;
END $$;

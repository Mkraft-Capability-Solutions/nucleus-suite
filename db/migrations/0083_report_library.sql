-- 0083 Report library: run history, favourites and saved filter views (src/server/modules/reports).
--
-- The report catalogue itself is code (src/server/modules/reports/registry.ts); these tables hold only what a member
-- does with it. Every table is tenant-scoped with ENABLE + FORCE row-level security through
-- app.current_tenant_is_authorized(tenant_id) and a tenant-led index, like every other tenant table (0065 pattern).
-- Rows are also owned by one membership: the service filters on membership_id, RLS is the tenant backstop.
-- Expand-only and re-runnable (IF NOT EXISTS / DROP POLICY IF EXISTS).
-- Reversal: DROP TABLE report_saved_views, report_favourites, report_runs.
CREATE TABLE IF NOT EXISTS report_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('run', 'export')),
  format text CHECK (format IS NULL OR format IN ('csv', 'xlsx', 'pdf')),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  row_count integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
  request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS report_runs_member_recent_idx ON report_runs (tenant_id, membership_id, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS report_favourites (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id, report_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS report_saved_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  report_id text NOT NULL CHECK (length(report_id) BETWEEN 1 AND 120),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  filters jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS report_saved_views_name_uq ON report_saved_views (tenant_id, membership_id, report_id, lower(name));
--> statement-breakpoint
DO $r$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['report_runs','report_favourites','report_saved_views'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_isolate', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)))', t || '_isolate', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_runtime', t);
    END IF;
  END LOOP;
END $r$;

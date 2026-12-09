-- Employee career lifecycle across a group of companies.
--
-- A conglomerate tenant runs several operating companies, often in different
-- industries, and moves people between them: a mining engineer seconded to the
-- logistics arm, a clerk promoted into the telecom head office. Each row is one
-- stint - the company, industry, plant and role an employee held from
-- `effective_from` until `effective_to` (null while it is the current stint).
-- The move itself is read from consecutive stints: what the employee moved FROM
-- is the stint before.
--
-- The group company is free text on purpose. Sister companies are frequently not
-- run on this HRMS at all, so they cannot be required to exist as legal entities
-- here; `legal_entity_id` links the stint when the company does.
CREATE TABLE IF NOT EXISTS employee_career_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN ('hire','transfer','promotion','secondment','redeployment','demotion','rehire')),
  group_company text NOT NULL CHECK (length(trim(group_company)) > 0),
  legal_entity_id uuid,
  industry text NOT NULL CHECK (length(trim(industry)) > 0),
  plant text,
  location text,
  country text,
  department text,
  job_title text NOT NULL CHECK (length(trim(job_title)) > 0),
  grade text,
  effective_from date NOT NULL,
  effective_to date,
  reason text,
  recorded_by_membership_id uuid,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, employee_id, effective_from),
  CHECK (effective_to IS NULL OR effective_to >= effective_from),
  FOREIGN KEY (tenant_id, employee_id) REFERENCES employees(tenant_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS employee_career_movements_employee_idx
  ON employee_career_movements (tenant_id, employee_id, effective_from DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS employee_career_movements_current_idx
  ON employee_career_movements (tenant_id, group_company, industry)
  WHERE effective_to IS NULL;
--> statement-breakpoint
ALTER TABLE employee_career_movements ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE employee_career_movements FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY employee_career_movements_isolate ON employee_career_movements
  USING (app.current_tenant_is_authorized(tenant_id))
  WITH CHECK (app.current_tenant_is_authorized(tenant_id));
--> statement-breakpoint
DO $grant$ BEGIN
IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employee_career_movements TO app_runtime';
END IF;
END $grant$;
--> statement-breakpoint
-- Reminder notifications are deduplicated per employee, stage and date so the
-- nightly run and an on-demand run can never notify the same person twice.
CREATE INDEX IF NOT EXISTS notifications_dedupe_key_idx
  ON notifications (tenant_id, (attributes->>'dedupe_key'))
  WHERE attributes ? 'dedupe_key';

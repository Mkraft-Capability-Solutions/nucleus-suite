-- 0065 Unified workflow engine core (ADR-0016, plan P0.1). EXPAND ONLY: new nullable columns, new tables, guards.
-- No existing column is dropped or rewritten; the 24 legacy studio instances keep their rows (new columns stay NULL).
-- Reversal: DROP TABLE outbox_consumer_receipts, workflow_policies, workflow_tasks; DROP the two app.wf_* functions, the
-- indexes scheduled_tasks_workflow_sla_uq, notifications_dedupe_uq, workflow_instances_subject_uq/state_idx; drop the added
-- workflow_instances/workflow_steps columns and their CHECKs (no legacy reader uses them).
-- Every new table is tenant-scoped with FORCE ROW LEVEL SECURITY through app.current_tenant_is_authorized(tenant_id).

-- 1. Step metadata the executor needs (kind, on-breach policy, order). on_breach can never be an auto-approve:
--    the CHECK makes "SLA breach approves" unrepresentable (owner decision, plan item 3).
ALTER TABLE workflow_steps ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'approval';
--> statement-breakpoint
ALTER TABLE workflow_steps ADD COLUMN IF NOT EXISTS on_breach text NOT NULL DEFAULT 'escalate';
--> statement-breakpoint
ALTER TABLE workflow_steps ADD COLUMN IF NOT EXISTS position integer;
--> statement-breakpoint
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workflow_steps_kind_check') THEN
    ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_kind_check CHECK (kind IN ('trigger','approval','task','condition','action','integration'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workflow_steps_on_breach_check') THEN
    ALTER TABLE workflow_steps ADD CONSTRAINT workflow_steps_on_breach_check CHECK (on_breach IN ('escalate','remind'));
  END IF;
END $c$;
--> statement-breakpoint

-- 2. Instance columns: subject reference, pinned state, requester, evaluation context, engine mode.
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS definition_code text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS subject_type text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS subject_id text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS state text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS current_step_key text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS requester_membership_id uuid;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS requester_employee_id uuid;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS mode text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS legacy_ref text;
--> statement-breakpoint
ALTER TABLE workflow_instances ADD COLUMN IF NOT EXISTS completed_at timestamptz;
--> statement-breakpoint
DO $c$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workflow_instances_state_check') THEN
    ALTER TABLE workflow_instances ADD CONSTRAINT workflow_instances_state_check
      CHECK (state IS NULL OR state IN ('in_progress','approved','rejected','cancelled','completed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'workflow_instances_mode_check') THEN
    ALTER TABLE workflow_instances ADD CONSTRAINT workflow_instances_mode_check
      CHECK (mode IS NULL OR mode IN ('engine','shadow','backfill'));
  END IF;
END $c$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS workflow_instances_subject_uq
  ON workflow_instances (tenant_id, definition_code, subject_type, subject_id) WHERE definition_code IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workflow_instances_state_idx ON workflow_instances (tenant_id, definition_code, state);
--> statement-breakpoint

-- 3. Tasks: one row per assignee per step activation. acting_for records delegation; legacy_ref links a backfilled
--    leave_approvals/payroll_approvals row (unique, so the backfill is idempotent).
CREATE TABLE IF NOT EXISTS workflow_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  workflow_instance_id uuid NOT NULL,
  workflow_step_id uuid,
  step_key text NOT NULL,
  assignee_membership_id uuid,
  acting_for_membership_id uuid,
  assignment_rule text NOT NULL DEFAULT 'unknown',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','escalated','superseded','completed')),
  decided_by_membership_id uuid,
  decided_by_user_id text,
  comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  escalation_level integer NOT NULL DEFAULT 0 CHECK (escalation_level >= 0),
  due_at timestamptz,
  decided_at timestamptz,
  legacy_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (workflow_instance_id, tenant_id) REFERENCES workflow_instances(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (workflow_step_id, tenant_id) REFERENCES workflow_steps(id, tenant_id) ON DELETE SET NULL (workflow_step_id),
  FOREIGN KEY (assignee_membership_id, tenant_id) REFERENCES memberships(id, tenant_id) ON DELETE SET NULL (assignee_membership_id),
  FOREIGN KEY (acting_for_membership_id, tenant_id) REFERENCES memberships(id, tenant_id) ON DELETE SET NULL (acting_for_membership_id),
  FOREIGN KEY (decided_by_membership_id, tenant_id) REFERENCES memberships(id, tenant_id) ON DELETE SET NULL (decided_by_membership_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workflow_tasks_inbox_idx ON workflow_tasks (tenant_id, assignee_membership_id, status, due_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workflow_tasks_instance_idx ON workflow_tasks (tenant_id, workflow_instance_id, status);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS workflow_tasks_legacy_ref_uq ON workflow_tasks (tenant_id, legacy_ref) WHERE legacy_ref IS NOT NULL;
--> statement-breakpoint

-- 4. Tenant policy values (thresholds, per-module engine mode legacy|shadow|engine).
CREATE TABLE IF NOT EXISTS workflow_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  definition_code text NOT NULL,
  policy_key text NOT NULL,
  value jsonb NOT NULL,
  updated_by_membership_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, definition_code, policy_key),
  UNIQUE (id, tenant_id)
);
--> statement-breakpoint

-- 5. Per-consumer outbox receipts: dedupe on (event, consumer), retry count, dead letter with the last error.
CREATE TABLE IF NOT EXISTS outbox_consumer_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  outbox_event_id uuid NOT NULL,
  consumer text NOT NULL,
  status text NOT NULL CHECK (status IN ('succeeded','failed','dead')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  last_error text,
  processed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, outbox_event_id, consumer),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (outbox_event_id, tenant_id) REFERENCES transactional_outbox(id, tenant_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS outbox_consumer_receipts_dead_idx ON outbox_consumer_receipts (tenant_id, status) WHERE status <> 'succeeded';
--> statement-breakpoint

-- 6. SLA timers are unique per (task, kind): a re-planned transition never double-schedules a reminder or escalation.
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_tasks_workflow_sla_uq
  ON scheduled_tasks (tenant_id, (payload->>'taskId'), (payload->>'kind'))
  WHERE task_type = 'workflow.sla';
--> statement-breakpoint
-- Notification delivery idempotency: one in-app row per (event, recipient).
CREATE UNIQUE INDEX IF NOT EXISTS notifications_dedupe_uq
  ON notifications (tenant_id, (attributes->>'dedupe_key')) WHERE attributes ? 'dedupe_key';
--> statement-breakpoint

-- 7. Guards used inside batched transactions (the driver sends statements as one batch, so a failed guard must raise).
CREATE OR REPLACE FUNCTION app.wf_lock_instance(candidate_id uuid, expected_version bigint)
RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE current_version bigint; current_state text;
BEGIN
  SELECT version, state INTO current_version, current_state FROM public.workflow_instances WHERE id = candidate_id FOR UPDATE;
  IF current_version IS NULL THEN RAISE EXCEPTION 'WF_NOT_FOUND' USING ERRCODE = 'P0404'; END IF;
  IF current_version <> expected_version THEN RAISE EXCEPTION 'WF_VERSION_CONFLICT' USING ERRCODE = 'P0409'; END IF;
  IF current_state IS DISTINCT FROM 'in_progress' THEN RAISE EXCEPTION 'WF_NOT_ACTIVE' USING ERRCODE = 'P0409'; END IF;
  RETURN current_version;
END $f$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.wf_assert_task_pending(candidate_id uuid)
RETURNS boolean LANGUAGE plpgsql AS $f$
DECLARE current_status text;
BEGIN
  SELECT status INTO current_status FROM public.workflow_tasks WHERE id = candidate_id FOR UPDATE;
  IF current_status IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'WF_TASK_NOT_PENDING' USING ERRCODE = 'P0409'; END IF;
  RETURN true;
END $f$;
--> statement-breakpoint

-- 8. Row-level security and grants on the new tables.
DO $r$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['workflow_tasks','workflow_policies','outbox_consumer_receipts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_isolate', t);
    EXECUTE format('CREATE POLICY %I ON %I USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)))', t || '_isolate', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_runtime', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT EXECUTE ON FUNCTION app.wf_lock_instance(uuid, bigint) TO app_runtime;
    GRANT EXECUTE ON FUNCTION app.wf_assert_task_pending(uuid) TO app_runtime;
  END IF;
END $r$;

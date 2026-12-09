-- 0081 Field visits and weekly timesheets.
--
-- Field visits (menu Time > Time tracking > Field staff, src/server/modules/field-visits) and the weekly timesheet
-- (Time tracking > Timesheets, src/server/modules/timesheets) store their records in hrms_operation_records
-- (resources 'field_visits' and 'timesheets'; RLS ENABLE + FORCE since 0016). This migration:
--   1. registers the self/team scopes of workforce.field (0018 registered only read/write/approve);
--   2. grants each workforce.field scope to every active role that already holds the same workforce.timesheets
--      scope (employee self-service, manager team review, owner/HR full access), and workforce.field.read to the
--      system time-office role (src/server/identity/role-templates.ts keeps the same pattern);
--   3. adds tenant-led expression indexes for the day / week lookups and a partial unique index that allows one open
--      (checked_in) visit per employee.
-- Re-runnable (IF NOT EXISTS / ON CONFLICT DO NOTHING). Expand-only.
-- Reversal: DROP INDEX hrms_field_visit_open_uq, hrms_field_visit_day_idx, hrms_timesheet_week_idx; DELETE the
-- role_permissions rows for the four workforce.field.{self,team}.* keys, then those permissions.
INSERT INTO permissions(permission_key, field_domain, risk)
SELECT 'workforce.field.' || action, 'ordinary', CASE WHEN action LIKE '%read' THEN 'standard' ELSE 'high' END
FROM unnest(ARRAY['self.read','self.write','team.read','team.approve']) action
ON CONFLICT (permission_key) DO NOTHING;
--> statement-breakpoint
DO $grant$
BEGIN
  PERFORM set_config('app.platform_admin', 'true', true);

  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT DISTINCT rp.tenant_id, rp.role_id, target.id
  FROM role_permissions rp
  JOIN permissions source ON source.id = rp.permission_id AND source.permission_key LIKE 'workforce.timesheets.%'
  JOIN roles r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id AND r.status = 'active'
  JOIN permissions target ON target.permission_key = 'workforce.field.' || substr(source.permission_key, length('workforce.timesheets.') + 1)
    AND target.status = 'active'
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING;

  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT r.tenant_id, r.id, p.id
  FROM roles r CROSS JOIN permissions p
  WHERE r.code = 'time-office' AND r.system_managed AND r.status = 'active'
    AND p.permission_key = 'workforce.field.read' AND p.status = 'active'
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING;
END $grant$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hrms_timesheet_week_idx ON hrms_operation_records (tenant_id, employee_id, (data->>'workDate')) WHERE resource = 'timesheets';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS hrms_field_visit_day_idx ON hrms_operation_records (tenant_id, (data->>'visitDate'), employee_id) WHERE resource = 'field_visits';
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS hrms_field_visit_open_uq ON hrms_operation_records (tenant_id, employee_id) WHERE resource = 'field_visits' AND status = 'checked_in';

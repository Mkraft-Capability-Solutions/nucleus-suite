-- 0066: System role templates the workflow engine routes to (ADR-0016): time-office (attendance regularization
-- step 2), it-admin (joiner access provisioning, exit IT clearance), asset-admin (joiner asset allocation, exit asset
-- return). Re-runnable; same templates as src/server/identity/role-templates.ts (SQL LIKE patterns), keep both in step.
-- Existing roles and 0055/0056 templates are untouched.
-- Reversal: DELETE FROM roles WHERE code IN ('time-office','it-admin','asset-admin') AND system_managed (cascades
-- role_permissions/membership_roles); the engine then falls back to hr-admin/owner.

DO $$
DECLARE
  template record;
BEGIN
  PERFORM set_config('app.platform_admin', 'true', true);
  FOR template IN
    SELECT * FROM (VALUES
      ('time-office', 'Time Office',
        ARRAY['tenant.read', 'employee.read', 'attendance.%', 'leave.read', 'audit.read', 'hr.helpdesk.self.%', 'workforce.%.self.%', 'document.self.%'],
        ARRAY[]::text[]),
      ('it-admin', 'IT Admin',
        ARRAY['tenant.read', 'employee.read', 'membership.read', 'membership.manage', 'role.read', 'integration.sync', 'audit.read',
              'attendance.self.%', 'hr.helpdesk.self.%', 'workforce.%.self.%', 'document.self.%'],
        ARRAY[]::text[]),
      ('asset-admin', 'Asset Admin',
        ARRAY['tenant.read', 'employee.read', 'workforce.assets.%', 'audit.read', 'attendance.self.%', 'hr.helpdesk.self.%', 'workforce.%.self.%', 'document.self.%'],
        ARRAY[]::text[])
    ) AS v(code, name, include_patterns, exclude_patterns)
  LOOP
    INSERT INTO roles (tenant_id, code, name, system_managed)
    SELECT t.id, template.code, template.name, true FROM tenants t
    ON CONFLICT (tenant_id, code) DO NOTHING;

    DELETE FROM role_permissions rp
    USING roles r
    WHERE rp.role_id = r.id AND rp.tenant_id = r.tenant_id AND r.code = template.code AND r.system_managed;

    INSERT INTO role_permissions (tenant_id, role_id, permission_id)
    SELECT r.tenant_id, r.id, p.id
    FROM roles r CROSS JOIN permissions p
    WHERE r.code = template.code AND r.system_managed AND p.status = 'active'
      AND p.permission_key LIKE ANY (template.include_patterns)
      AND NOT (p.permission_key LIKE ANY (template.exclude_patterns))
    ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING;
  END LOOP;
END $$;

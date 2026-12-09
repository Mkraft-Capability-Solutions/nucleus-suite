-- 0056: New system role templates and D5 conversion (ADR NEW_0018). Re-runnable. Same templates as
-- src/server/identity/role-templates.ts (SQL LIKE patterns); keep both in step.
--
-- * Creates hr-admin (tenant administrator), finance-approver and auditor in every organisation and (re)applies their
--   permission sets. Existing templates (owner, hr-manager, payroll-admin, manager, employee) are untouched.
-- * D5: tenant roles coded `admin` or `super_admin` no longer get every permission implicitly. Their active member
--   assignments move to the organisation's hr-admin role (explicit permissions), and the old role is retired, which
--   frees nothing: the codes stay reserved by the application. Tenant audit_events rows record each conversion.

DO $$
DECLARE
  template record;
BEGIN
  PERFORM set_config('app.platform_admin', 'true', true);
  FOR template IN
    SELECT * FROM (VALUES
      ('hr-admin', 'HR Admin', ARRAY['%'], ARRAY[]::text[]),
      ('finance-approver', 'Finance Approver',
        ARRAY['tenant.read', 'employee.read', 'payroll.read', 'payroll.rate.read', 'payroll.accounting', 'payroll.settlement',
              'loan.%', 'compliance.filing.approve', 'leave.encashment', 'workforce.travel.read', 'workforce.travel.approve',
              'audit.read', 'attendance.self.%', 'hr.helpdesk.self.%', 'workforce.%.self.%', 'document.self.%'],
        ARRAY['payroll.run']),
      ('auditor', 'Auditor', ARRAY['%.read', 'audit.read'], ARRAY['employee.health.read', 'employee.birthdate.read'])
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

  -- D5: move members of roles coded admin / super_admin to hr-admin, then retire those roles.
  INSERT INTO membership_roles (tenant_id, membership_id, role_id)
  SELECT mr.tenant_id, mr.membership_id, target.id
  FROM membership_roles mr
  JOIN roles legacy ON legacy.id = mr.role_id AND legacy.tenant_id = mr.tenant_id
  JOIN roles target ON target.tenant_id = mr.tenant_id AND target.code = 'hr-admin'
  WHERE lower(replace(legacy.code, '-', '_')) IN ('admin', 'super_admin') AND legacy.status = 'active'
    AND mr.revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM membership_roles x WHERE x.tenant_id = mr.tenant_id AND x.membership_id = mr.membership_id
      AND x.role_id = target.id AND x.revoked_at IS NULL);

  INSERT INTO audit_events (tenant_id, action, entity_type, entity_id, reason, before, after)
  SELECT r.tenant_id, 'role.converted_to_template', 'role', r.id::text, 'ADR NEW_0018 D5: reserved role code converted',
    jsonb_build_object('code', r.code, 'status', r.status), jsonb_build_object('status', 'retired', 'replacement', 'hr-admin')
  FROM roles r WHERE lower(replace(r.code, '-', '_')) IN ('admin', 'super_admin') AND r.status = 'active';

  UPDATE membership_roles mr SET revoked_at = now()
  FROM roles r
  WHERE r.id = mr.role_id AND r.tenant_id = mr.tenant_id AND mr.revoked_at IS NULL
    AND lower(replace(r.code, '-', '_')) IN ('admin', 'super_admin') AND r.status = 'active';

  UPDATE roles SET status = 'retired', updated_at = now()
  WHERE lower(replace(code, '-', '_')) IN ('admin', 'super_admin') AND status = 'active';
END $$;

-- 0080 Role-template owners can read the roles they own.
--
-- A member who administers role templates (role.manage: create roles, grant pages, cards and actions) could not open
-- the Access Control Studio, the Settings RBAC tab or the role preview, because those read paths enforce role.read
-- (src/server/access/role-admin.ts) and some seeded roles were given role.manage alone (scripts/seed-demo-tenants.ts
-- hr-manager, custom roles built in the studio). This grants role.read to every active role that holds role.manage and
-- lacks it, in every organisation. Template roles that match '%' already hold both.
--
-- Re-runnable: inserts only missing grants (ON CONFLICT DO NOTHING). Expand-only. Reverse: not needed (role.read is a
-- subset of role.manage); a role can be narrowed again in the Access Control Studio.
DO $$
BEGIN
  PERFORM set_config('app.platform_admin', 'true', true);

  INSERT INTO role_permissions (tenant_id, role_id, permission_id)
  SELECT DISTINCT rp.tenant_id, rp.role_id, readable.id
  FROM role_permissions rp
  JOIN permissions manage ON manage.id = rp.permission_id AND manage.permission_key = 'role.manage'
  JOIN roles r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id AND r.status = 'active'
  CROSS JOIN permissions readable
  WHERE readable.permission_key = 'role.read' AND readable.status = 'active'
  ON CONFLICT (tenant_id, role_id, permission_id) DO NOTHING;
END $$;

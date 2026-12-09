-- Seven legacy tables (job_requisitions, performance_reviews, roster_schedule, shift_master, location_master, statutory_register,
-- contractor_workforce) keep tenant_id as text. dash_mark_dirty() inserted that text into dash_dirty.tenant_id (uuid), so any write to
-- those tables failed with 'column "tenant_id" is of type uuid but expression is of type text'. Cast explicitly; non-uuid text is skipped.
CREATE OR REPLACE FUNCTION public.dash_mark_dirty()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO dash_dirty (tenant_id, dashboard, dirty_at)
      SELECT DISTINCT o.tenant_id::text::uuid, d.dashboard, now()
      FROM old_rows o
      CROSS JOIN (VALUES ('people-command-centre'), ('hr-operations-console'), ('manager-cockpit'), ('employee-home')) AS d(dashboard)
      WHERE o.tenant_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ON CONFLICT (tenant_id, dashboard) DO UPDATE SET dirty_at = excluded.dirty_at;
  ELSE
    INSERT INTO dash_dirty (tenant_id, dashboard, dirty_at)
      SELECT DISTINCT n.tenant_id::text::uuid, d.dashboard, now()
      FROM new_rows n
      CROSS JOIN (VALUES ('people-command-centre'), ('hr-operations-console'), ('manager-cockpit'), ('employee-home')) AS d(dashboard)
      WHERE n.tenant_id::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ON CONFLICT (tenant_id, dashboard) DO UPDATE SET dirty_at = excluded.dirty_at;
  END IF;
  RETURN NULL;
END $function$;

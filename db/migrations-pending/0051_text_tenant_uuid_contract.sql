-- 0051 CONTRACT: swap the seven legacy tables to a uuid tenant_id (expand was 0050). ADR NEW_0019.
--
-- Per table, inside the migration transaction (short ACCESS EXCLUSIVE lock; every step is catalog-only because
-- 0050 already backfilled, validated the FK and validated a NOT NULL check):
--   drop the text-helper policy, the sync trigger and the text index → drop text tenant_id → rename tenant_uuid to
--   tenant_id → SET NOT NULL (proved by the validated check, no table scan) → rename FK/index to canonical names →
--   recreate <t>_isolate on app.current_tenant_is_authorized(uuid) with USING and WITH CHECK.
-- Running application code is shape-agnostic (untyped parameters, `::text` casts only in tooling), so the swap needs no
-- coordinated deploy.
--
-- Reverse (fix-forward migration, not an edit of this file): ADD COLUMN tenant_text text; UPDATE SET tenant_text =
-- tenant_id::text; swap names back; recreate app.current_tenant_is_authorized_text (0047) and the 0047 policies.
-- tenant_id values are preserved exactly (uuid ↔ canonical lower-case text), so the reversal loses no data.
DO $contract$
DECLARE
  t text;
  legacy text[] := ARRAY['job_requisitions', 'performance_reviews', 'roster_schedule', 'shift_master', 'location_master',
                         'statutory_register', 'contractor_workforce'];
BEGIN
  FOREACH t IN ARRAY legacy LOOP
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'tenant_uuid');

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_isolate', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_tenant_uuid_sync', t);
    EXECUTE format('DROP INDEX IF EXISTS public.%I', t || '_tenant_idx');
    EXECUTE format('ALTER TABLE public.%I DROP COLUMN tenant_id', t);
    EXECUTE format('ALTER TABLE public.%I RENAME COLUMN tenant_uuid TO tenant_id', t);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET NOT NULL', t);
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', t, t || '_tenant_uuid_not_null');
    EXECUTE format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', t, t || '_tenant_uuid_fkey', t || '_tenant_id_fkey');
    EXECUTE format('ALTER INDEX public.%I RENAME TO %I', t || '_tenant_uuid_status_idx', t || '_tenant_idx');
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON public.%I
      USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)))',
      t || '_isolate', t);
  END LOOP;
END $contract$;
--> statement-breakpoint
DROP FUNCTION IF EXISTS app.sync_text_tenant_uuid();

-- 0053 RLS gaps found by the coverage test (src/lib/db/rls-coverage.integration.test.ts):
-- announcements, induction_tasks and ot_requests had RLS enabled but not forced and no policy, so the runtime role
-- (app_runtime, NOBYPASSRLS) could read and write nothing, while the owner role saw every tenant.
-- Expand-only and idempotent. Reverse: DROP POLICY <t>_isolate; ALTER TABLE <t> NO FORCE ROW LEVEL SECURITY.
DO $rls$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['announcements', 'induction_tasks', 'ot_requests'] LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'tenant_id' AND data_type = 'uuid');
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_isolate', t);
    EXECUTE format('CREATE POLICY %I ON public.%I
      USING ((SELECT app.current_tenant_is_authorized(tenant_id))) WITH CHECK ((SELECT app.current_tenant_is_authorized(tenant_id)))',
      t || '_isolate', t);
  END LOOP;
END $rls$;

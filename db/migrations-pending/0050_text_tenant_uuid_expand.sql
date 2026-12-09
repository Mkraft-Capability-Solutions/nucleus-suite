-- 0050 EXPAND: uuid tenant column for the seven legacy tables whose tenant_id is TEXT
-- (job_requisitions, performance_reviews, roster_schedule, shift_master, location_master, statutory_register,
-- contractor_workforce). ADR NEW_0019, rule NEW_DATABASE-MIGRATIONS (expand → migrate → contract).
--
-- This step is additive and safe while the previous application version is running:
--   1. validate: every existing tenant_id must be a uuid that names a tenant (else the migration aborts and lists counts;
--      fix the rows, never cast them away);
--   2. add tenant_uuid (nullable), keep it in sync from tenant_id with a BEFORE INSERT/UPDATE trigger, so writes from
--      the old application (which only sets tenant_id) are covered;
--   3. backfill, then add the FK to tenants and a NOT NULL check as NOT VALID and VALIDATE them (no long ACCESS EXCLUSIVE locks; the backfill UPDATE row-locks these small register tables for the migration —
--      batch it first with a script if a table ever grows large);
--   4. index (tenant_uuid, status) so the swapped column already has its tenant-leading index.
-- The application reads/writes `tenant_id` with untyped parameters, so it works against both shapes.
-- Contract (column swap, policies on the uuid helper) is 0051.
--
-- Reverse (before 0051 only): DROP TRIGGER <t>_tenant_uuid_sync; ALTER TABLE <t> DROP COLUMN tenant_uuid;
-- DROP FUNCTION app.sync_text_tenant_uuid(). No data is lost: tenant_id (text) is untouched by this step.
CREATE OR REPLACE FUNCTION app.sync_text_tenant_uuid() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- A non-uuid tenant_id raises invalid_text_representation, rejecting the write (no silent NULL tenant).
  NEW.tenant_uuid := NEW.tenant_id::uuid;
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $expand$
DECLARE
  t text;
  bad bigint;
  orphan bigint;
  legacy text[] := ARRAY['job_requisitions', 'performance_reviews', 'roster_schedule', 'shift_master', 'location_master',
                         'statutory_register', 'contractor_workforce'];
BEGIN
  FOREACH t IN ARRAY legacy LOOP
    -- Only tables that still carry the legacy text column (idempotent; a replay after 0051 is a no-op).
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'tenant_id' AND data_type = 'text');

    EXECUTE format($q$SELECT count(*) FROM public.%I
      WHERE tenant_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'$q$, t) INTO bad;
    EXECUTE format($q$SELECT count(*) FROM public.%I x
      WHERE x.tenant_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND NOT EXISTS (SELECT 1 FROM public.tenants tn WHERE tn.id = x.tenant_id::uuid)$q$, t) INTO orphan;
    IF bad > 0 OR orphan > 0 THEN
      RAISE EXCEPTION '0050: %: % row(s) with a non-uuid tenant_id and % row(s) naming no tenant; fix them before migrating', t, bad, orphan;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tenant_uuid uuid', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', t || '_tenant_uuid_sync', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF tenant_id, tenant_uuid ON public.%I
      FOR EACH ROW EXECUTE FUNCTION app.sync_text_tenant_uuid()', t || '_tenant_uuid_sync', t);
    EXECUTE format('UPDATE public.%I SET tenant_uuid = tenant_id::uuid WHERE tenant_uuid IS DISTINCT FROM tenant_id::uuid', t);

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_tenant_uuid_fkey' AND conrelid = ('public.' || t)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (tenant_uuid) REFERENCES public.tenants(id) ON DELETE CASCADE NOT VALID',
        t, t || '_tenant_uuid_fkey');
    END IF;
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', t, t || '_tenant_uuid_fkey');

    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = t || '_tenant_uuid_not_null' AND conrelid = ('public.' || t)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (tenant_uuid IS NOT NULL) NOT VALID', t, t || '_tenant_uuid_not_null');
    END IF;
    EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', t, t || '_tenant_uuid_not_null');

    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (tenant_uuid, status)', t || '_tenant_uuid_status_idx', t);
  END LOOP;
END $expand$;

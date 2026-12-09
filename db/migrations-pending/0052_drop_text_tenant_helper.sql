-- 0052 CONTRACT (cleanup): drop app.current_tenant_is_authorized_text (0047) once no policy uses it.
-- 0051 moved the last seven text-tenant tables to app.current_tenant_is_authorized(uuid). The function is dropped only
-- when no policy expression still names it (a database with an unexpected extra table keeps it and logs a notice).
-- Reverse: re-run the CREATE FUNCTION block of 0047.
DO $drop$
DECLARE users bigint;
BEGIN
  SELECT count(*) INTO users FROM pg_policy p
  WHERE coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
        LIKE '%current_tenant_is_authorized_text%';
  IF users = 0 THEN
    DROP FUNCTION IF EXISTS app.current_tenant_is_authorized_text(text);
  ELSE
    RAISE NOTICE '0052: app.current_tenant_is_authorized_text kept; % policy(ies) still use it', users;
  END IF;
END $drop$;

-- Owner directive 2026-12-08: hidden operator accounts (platform admin, platform owner) are created with a password only;
-- the authenticator is enrolled at the first sign-in (QR code shown once), afterwards every sign-in needs the code.
-- * operators.totp_secret_enc (CLI copy) becomes optional; the database-only secret lives in platform.operator_totp.
-- * platform.operator_totp_pending: a 10-minute enrolment secret, generated and read only by definer functions.
-- * app_runtime may read operators.role_code (actor kind) and call the three enrolment functions.
ALTER TABLE platform.operators ALTER COLUMN totp_secret_enc DROP NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.operator_totp_pending (
  operator_id uuid PRIMARY KEY REFERENCES platform.operators(id) ON DELETE CASCADE,
  secret bytea NOT NULL CHECK (octet_length(secret) BETWEEN 16 AND 64),
  expires_at timestamptz NOT NULL
);
--> statement-breakpoint
REVOKE ALL ON platform.operator_totp_pending FROM PUBLIC;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.operator_needs_enrolment(operator uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT EXISTS (SELECT 1 FROM platform.operators o WHERE o.id = operator AND o.status = 'active')
     AND NOT EXISTS (SELECT 1 FROM platform.operator_totp t WHERE t.operator_id = operator)
$$;
--> statement-breakpoint
-- Issues (or re-issues) the enrolment secret. The caller has verified the password; refused once enrolled.
CREATE OR REPLACE FUNCTION platform.begin_operator_enrolment(operator uuid) RETURNS bytea
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE s bytea := gen_random_bytes(20);
BEGIN
  IF NOT platform.operator_needs_enrolment(operator) THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  INSERT INTO platform.operator_totp_pending (operator_id, secret, expires_at) VALUES (operator, s, now() + interval '10 minutes')
    ON CONFLICT (operator_id) DO UPDATE SET secret = excluded.secret, expires_at = excluded.expires_at;
  RETURN s;
END $$;
--> statement-breakpoint
-- Confirms the first code against the pending secret, makes it the operator's secret and opens the session.
CREATE OR REPLACE FUNCTION platform.complete_operator_enrolment(operator uuid, code text, token_hash bytea, minutes integer, email_key bytea, client_key bytea)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
DECLARE p record; step bigint;
BEGIN
  IF NOT platform.operator_needs_enrolment(operator) THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  SELECT x.secret INTO p FROM platform.operator_totp_pending x WHERE x.operator_id = operator AND x.expires_at > now() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  step := platform.totp_match(p.secret, code, 0);
  IF step IS NULL THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  INSERT INTO platform.operator_totp (operator_id, secret, last_step) VALUES (operator, p.secret, step - 1);
  DELETE FROM platform.operator_totp_pending WHERE operator_id = operator;
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id)
    VALUES ('platform_admin', operator::text, 'platform.operator_totp_enrolled', 'operator', operator::text);
  RETURN platform.open_operator_session(operator, code, token_hash, minutes, email_key, client_key);
END $$;
--> statement-breakpoint
DO $$ DECLARE f record; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_definer') THEN
    GRANT ALL ON platform.operator_totp_pending TO platform_definer;
    FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'platform' AND p.proname IN ('operator_needs_enrolment', 'begin_operator_enrolment', 'complete_operator_enrolment', 'current_actor') LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO platform_definer', f.sig);
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT (role_code) ON platform.operators TO app_runtime;
    GRANT EXECUTE ON FUNCTION platform.operator_needs_enrolment(uuid), platform.begin_operator_enrolment(uuid),
      platform.complete_operator_enrolment(uuid, text, bytea, integer, bytea, bytea) TO app_runtime;
  END IF;
END $$;

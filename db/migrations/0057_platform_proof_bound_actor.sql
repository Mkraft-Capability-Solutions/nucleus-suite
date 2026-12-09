-- 0057: Proof-bound platform actor (ADR NEW_0018, security review findings 1-3). Re-runnable; requires 0055.
--
-- The platform actor is no longer a claim the application sets. Every platform request puts the raw session token it
-- holds into app.platform_proof (transaction-local); the definer functions hash it and look up an unexpired,
-- non-revoked session row:
--   * platform.operator_sessions      -> the break-glass supreme admin ('platform_admin');
--   * platform.principal_mfa_sessions -> a platform owner / super admin whose second factor was verified, bound to a
--                                        still-valid application session (public.session), holding an active grant.
-- Only token hashes are stored, so reading the tables never yields a usable proof. Sessions are created only by
-- definer functions that verify the TOTP code INSIDE the database (pgcrypto HMAC-SHA1, RFC 6238), against secrets
-- app_runtime cannot read: an attacker who can run SQL as app_runtime but has no authenticator cannot open a
-- session, forge an actor, write an audit row or claim an Idempotency-Key.
--
-- All platform-plane writes go through SECURITY DEFINER functions owned by the non-login role platform_definer with a
-- pinned search_path. app_runtime keeps only: SELECT on non-secret operator columns (password check), SELECT on
-- session hashes and enrolment state, INSERT on login_attempts (throttle source), the scoped views and EXECUTE.
-- Reversal: DROP the functions below and re-grant the 0045 privileges (not recommended: reopens the findings).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'platform_definer') THEN
    CREATE ROLE platform_definer NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
  BEGIN
    EXECUTE format('GRANT platform_definer TO %I', current_user);
  EXCEPTION WHEN OTHERS THEN NULL; -- already a member (or the creator holds it implicitly)
  END;
END $$;
--> statement-breakpoint
GRANT USAGE, CREATE ON SCHEMA platform TO platform_definer;
--> statement-breakpoint
GRANT ALL ON ALL TABLES IN SCHEMA platform TO platform_definer;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO platform_definer;
--> statement-breakpoint
GRANT SELECT ON public."user", public.session TO platform_definer;
--> statement-breakpoint
GRANT REFERENCES ON public."user", public.tenants TO platform_definer;
--> statement-breakpoint
-- Break-glass TOTP secret, readable only by the definer functions (provisioned by scripts/admin/set-platform-admin.ts
-- or scripts/admin/sync-operator-totp.ts with the owner role). The AES copy in platform.operators stays for the CLIs.
CREATE TABLE IF NOT EXISTS platform.operator_totp (
  operator_id uuid PRIMARY KEY REFERENCES platform.operators(id) ON DELETE CASCADE,
  secret bytea NOT NULL CHECK (octet_length(secret) BETWEEN 16 AND 64),
  last_step bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
REVOKE ALL ON platform.operator_totp FROM PUBLIC;
--> statement-breakpoint
GRANT ALL ON platform.operator_totp TO platform_definer;
--> statement-breakpoint
-- RFC 4226 HOTP / RFC 6238 TOTP (SHA-1, 6 digits, 30 s), identical to src/server/platform-control/crypto.ts.
CREATE OR REPLACE FUNCTION platform.totp_at(secret bytea, step bigint) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE mac bytea; off integer; bin bigint;
BEGIN
  mac := hmac(int8send(step), secret, 'sha1');
  off := get_byte(mac, 19) & 15;
  bin := ((get_byte(mac, off) & 127)::bigint << 24) | (get_byte(mac, off + 1)::bigint << 16)
       | (get_byte(mac, off + 2)::bigint << 8) | get_byte(mac, off + 3)::bigint;
  RETURN lpad((bin % 1000000)::text, 6, '0');
END $$;
--> statement-breakpoint
-- The matched step (window +/-1), or NULL. Steps at or before last_step are refused (no code accepted twice).
CREATE OR REPLACE FUNCTION platform.totp_match(secret bytea, code text, last_step bigint) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public AS $$
DECLARE current_step bigint := floor(extract(epoch FROM clock_timestamp()) / 30)::bigint; candidate bigint;
BEGIN
  IF code IS NULL OR code !~ '^\d{6}$' THEN RETURN NULL; END IF;
  FOR delta IN -1..1 LOOP
    candidate := current_step + delta;
    IF candidate > last_step AND platform.totp_at(secret, candidate) = code THEN RETURN candidate; END IF;
  END LOOP;
  RETURN NULL;
END $$;
--> statement-breakpoint
-- The actor proven by app.platform_proof (raw session token), or no row.
CREATE OR REPLACE FUNCTION platform.current_actor() RETURNS TABLE (kind text, ref text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE proof text := nullif(current_setting('app.platform_proof', true), ''); h bytea; script text;
BEGIN
  IF proof IS NULL OR length(proof) > 256 THEN
    script := platform.script_actor();
    IF script IS NOT NULL THEN RETURN QUERY SELECT 'script'::text, script; END IF;
    RETURN;
  END IF;
  h := digest(proof, 'sha256');
  RETURN QUERY
    SELECT 'platform_admin'::text, o.id::text FROM platform.operator_sessions s JOIN platform.operators o ON o.id = s.operator_id
    WHERE s.token_hash = h AND s.revoked_at IS NULL AND s.expires_at > now() AND o.status = 'active';
  IF FOUND THEN RETURN; END IF;
  RETURN QUERY
    SELECT g.role_code, m.user_id FROM platform.principal_mfa_sessions m
    JOIN public.session a ON a.id = m.auth_session_id AND a.user_id = m.user_id AND a.expires_at > now()
    JOIN platform.role_grants g ON g.user_id = m.user_id AND g.revoked_at IS NULL
    WHERE m.token_hash = h AND m.revoked_at IS NULL AND m.expires_at > now()
    LIMIT 1;
END $$;
--> statement-breakpoint
-- Setup CLIs (owner-role connections only): a named 'script' actor. A session whose login role is a member of
-- app_runtime can never take this path, so the application cannot use it.
CREATE OR REPLACE FUNCTION platform.script_actor() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT CASE WHEN NOT pg_has_role(session_user, 'app_runtime', 'MEMBER')
    AND nullif(current_setting('app.platform_script', true), '') ~ '^[a-z][a-z0-9:_-]{2,60}$'
    THEN current_setting('app.platform_script', true) END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.tenant_in_scope(candidate uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT CASE platform.verified_actor_kind()
    WHEN 'platform_admin' THEN true
    WHEN 'platform_owner' THEN true
    WHEN 'script' THEN true
    WHEN 'super_admin' THEN EXISTS (SELECT 1 FROM platform.tenant_ownership o
      WHERE o.tenant_id = candidate AND o.owner_user_id = platform.actor_ref())
    ELSE false END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.verified_actor_kind() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT kind FROM platform.current_actor() LIMIT 1
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.actor_ref() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
  SELECT ref FROM platform.current_actor() LIMIT 1
$$;
--> statement-breakpoint
-- The only way app_runtime writes an audit row: actor derived from the proof, never from the caller.
CREATE OR REPLACE FUNCTION platform.append_audit(action text, target_type text, target_id text, reason text, detail jsonb, key text, fingerprint text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
DECLARE k text; r text; id uuid;
BEGIN
  SELECT a.kind, a.ref INTO k, r FROM platform.current_actor() a LIMIT 1;
  IF k IS NULL THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  IF action !~ '^platform\.[a-z_]{3,60}$' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, reason, detail, idempotency_key, request_fingerprint)
  VALUES (k, r, action, target_type, target_id, reason, coalesce(detail, '{}'::jsonb), key, fingerprint)
  RETURNING audit_events.id INTO id;
  RETURN id;
END $$;
--> statement-breakpoint
-- Break-glass session: the application has checked the password (scrypt); the TOTP code is verified HERE.
CREATE OR REPLACE FUNCTION platform.open_operator_session(operator uuid, code text, token_hash bytea, minutes integer, email_key bytea, client_key bytea)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
DECLARE t record; step bigint; expires timestamptz;
BEGIN
  IF minutes NOT BETWEEN 1 AND 60 OR octet_length(token_hash) <> 32 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  SELECT x.secret, x.last_step INTO t FROM platform.operator_totp x JOIN platform.operators o ON o.id = x.operator_id
    WHERE x.operator_id = operator AND o.status = 'active' FOR UPDATE OF x;
  IF NOT FOUND THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  step := platform.totp_match(t.secret, code, t.last_step);
  IF step IS NULL THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  UPDATE platform.operator_totp SET last_step = step, updated_at = now() WHERE operator_id = operator;
  UPDATE platform.operators SET totp_last_step = step, last_login_at = now(), updated_at = now() WHERE id = operator;
  expires := now() + make_interval(mins => minutes);
  INSERT INTO platform.operator_sessions (token_hash, operator_id, expires_at) VALUES (token_hash, operator, expires);
  INSERT INTO platform.login_attempts (email_hmac, client_hash, outcome) VALUES (email_key, client_key, 'success');
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id)
    VALUES ('platform_admin', operator::text, 'platform.break_glass_login', 'operator', operator::text);
  RETURN expires;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.close_operator_session(proof text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE op uuid;
BEGIN
  IF proof IS NULL OR length(proof) > 256 THEN RETURN false; END IF;
  UPDATE platform.operator_sessions SET revoked_at = now() WHERE token_hash = digest(proof, 'sha256') AND revoked_at IS NULL
    RETURNING operator_id INTO op;
  IF op IS NULL THEN RETURN false; END IF;
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id)
    VALUES ('platform_admin', op::text, 'platform.break_glass_logout', 'operator', op::text);
  RETURN true;
END $$;
--> statement-breakpoint
-- Step-up for the supreme admin's database actions: a fresh code, consumed.
CREATE OR REPLACE FUNCTION platform.operator_step_up(code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform AS $$
DECLARE k text; r text; t record; step bigint;
BEGIN
  SELECT a.kind, a.ref INTO k, r FROM platform.current_actor() a LIMIT 1;
  IF k IS DISTINCT FROM 'platform_admin' THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  SELECT x.secret, x.last_step INTO t FROM platform.operator_totp x WHERE x.operator_id = r::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  step := platform.totp_match(t.secret, code, t.last_step);
  IF step IS NULL THEN RAISE EXCEPTION 'BAD_TOTP' USING ERRCODE = 'P0401'; END IF;
  UPDATE platform.operator_totp SET last_step = step, updated_at = now() WHERE operator_id = r::uuid;
  RETURN true;
END $$;
--> statement-breakpoint
-- Application session -> user id, for a user who holds an active platform role (NULL otherwise).
CREATE OR REPLACE FUNCTION platform.session_principal(auth_token text) RETURNS TABLE (user_id text, session_id text, role_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
  SELECT a.user_id, a.id, g.role_code FROM public.session a
  JOIN public."user" u ON u.id = a.user_id AND u.status = 'active'
  JOIN platform.role_grants g ON g.user_id = a.user_id AND g.revoked_at IS NULL
  WHERE a.token = auth_token AND a.expires_at > now()
  LIMIT 1
$$;
--> statement-breakpoint
-- D6 enrolment: a new secret, returned once, only while no enrolment is confirmed.
CREATE OR REPLACE FUNCTION platform.mfa_begin(auth_token text) RETURNS bytea
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE p record; secret bytea := gen_random_bytes(20); changed integer;
BEGIN
  SELECT * INTO p FROM platform.session_principal(auth_token);
  IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  INSERT INTO platform.principal_mfa AS m (user_id, totp_secret) VALUES (p.user_id, secret)
  ON CONFLICT (user_id) DO UPDATE SET totp_secret = EXCLUDED.totp_secret, totp_last_step = 0, updated_at = now()
    WHERE m.confirmed_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed = 0 THEN RAISE EXCEPTION 'ALREADY_ENROLLED' USING ERRCODE = 'P0409'; END IF;
  RETURN secret;
END $$;
--> statement-breakpoint
-- D6 verification: code checked here, step consumed, enrolment confirmed, step-up session bound to the app session.
CREATE OR REPLACE FUNCTION platform.mfa_verify(auth_token text, code text, token_hash bytea, hours integer, window_minutes integer, max_failures integer)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, platform, public AS $$
DECLARE p record; m record; step bigint; expires timestamptz;
BEGIN
  IF hours NOT BETWEEN 1 AND 24 OR octet_length(token_hash) <> 32 THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  SELECT * INTO p FROM platform.session_principal(auth_token);
  IF NOT FOUND THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0403'; END IF;
  SELECT * INTO m FROM platform.principal_mfa x WHERE x.user_id = p.user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MFA_SETUP_REQUIRED' USING ERRCODE = 'P0409'; END IF;
  IF m.failed_window_started_at > now() - make_interval(mins => window_minutes) AND m.failed_count >= max_failures THEN
    RAISE EXCEPTION 'RATE_LIMITED' USING ERRCODE = 'P0429';
  END IF;
  step := platform.totp_match(m.totp_secret, code, m.totp_last_step);
  IF step IS NULL THEN
    UPDATE platform.principal_mfa SET
      failed_count = CASE WHEN failed_window_started_at > now() - make_interval(mins => window_minutes) THEN failed_count + 1 ELSE 1 END,
      failed_window_started_at = CASE WHEN failed_window_started_at > now() - make_interval(mins => window_minutes) THEN failed_window_started_at ELSE now() END,
      updated_at = now()
    WHERE user_id = p.user_id;
    RETURN NULL; -- caller maps NULL to 401; the failure count is committed
  END IF;
  UPDATE platform.principal_mfa SET totp_last_step = step, confirmed_at = coalesce(confirmed_at, now()), failed_count = 0,
    failed_window_started_at = NULL, updated_at = now() WHERE user_id = p.user_id;
  expires := now() + make_interval(hours => hours);
  INSERT INTO platform.principal_mfa_sessions (token_hash, user_id, auth_session_id, expires_at) VALUES (token_hash, p.user_id, p.session_id, expires);
  INSERT INTO platform.audit_events (actor_kind, actor_ref, action, target_type, target_id)
    VALUES (p.role_code, p.user_id, 'platform.mfa_verify', 'user', p.user_id);
  RETURN expires;
END $$;
--> statement-breakpoint
-- Definer ownership: every platform function and view belongs to platform_definer.
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'platform' LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO platform_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
  END LOOP;
  FOR f IN SELECT c.oid::regclass AS rel FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'platform' AND c.relkind = 'v' LOOP
    EXECUTE format('ALTER VIEW %s OWNER TO platform_definer', f.rel);
  END LOOP;
END $$;
--> statement-breakpoint
-- The tenant insert trigger must keep working for the application (it runs as definer; EXECUTE is not checked for triggers).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM app_runtime;
    GRANT USAGE ON SCHEMA platform TO app_runtime;
    GRANT SELECT (id, email_hmac, password_hash, status) ON platform.operators TO app_runtime;
    GRANT SELECT ON platform.operator_sessions TO app_runtime;
    GRANT SELECT, INSERT ON platform.login_attempts TO app_runtime;
    GRANT SELECT ON platform.roles TO app_runtime;
    GRANT SELECT (user_id, confirmed_at) ON platform.principal_mfa TO app_runtime;
    GRANT SELECT ON platform.principal_mfa_sessions TO app_runtime;
    GRANT SELECT ON platform.v_role_grants, platform.v_tenant_ownership, platform.v_audit_events TO app_runtime;
    GRANT EXECUTE ON FUNCTION platform.verified_actor_kind(), platform.actor_ref(), platform.tenant_in_scope(uuid),
      platform.active_role_of(text), platform.principal_hidden(text), platform.prior_fingerprint(text),
      platform.grant_role(text, text, text, text), platform.revoke_role(text, text, boolean, text, text, text),
      platform.assign_tenant_owner(uuid, text, text, text),
      platform.append_audit(text, text, text, text, jsonb, text, text),
      platform.open_operator_session(uuid, text, bytea, integer, bytea, bytea), platform.close_operator_session(text),
      platform.operator_step_up(text), platform.mfa_begin(text),
      platform.mfa_verify(text, text, bytea, integer, integer, integer) TO app_runtime;
  END IF;
END $$;

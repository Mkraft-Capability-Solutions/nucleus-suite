-- 0045: Platform control plane (ADR NEW_0015). Expand-only: a new schema `platform`, new tables, trigger
-- functions, grants. No existing table, column or row is changed, so it is safe with the app running.
--
-- The control plane lives apart from tenant tables. Nothing here is tenant-scoped; access is by grants
-- (server role only), and the application checks the platform principal before any statement runs.
--
-- platform.operators          the break-glass platform administrator (at most ONE active row). The email is
--                             stored only as HMAC-SHA256(pepper, normalised email); the password as a scrypt hash;
--                             the mandatory TOTP secret encrypted at rest (AES-256-GCM). Created by the CLI
--                             `scripts/admin/set-platform-admin.ts`, never by a migration.
-- platform.operator_sessions  short break-glass sessions: only the SHA-256 of the cookie token is stored.
-- platform.login_attempts     every break-glass login attempt (append-only); also the rate-limit source.
-- platform.roles              control-plane roles (seeded: super_admin).
-- platform.role_grants        a role granted to an existing application user (public."user").
-- platform.audit_events       append-only audit of every control-plane change, carrying the request's
--                             Idempotency-Key (unique per actor) so a retried POST replays instead of writing twice.
CREATE SCHEMA IF NOT EXISTS platform;
--> statement-breakpoint
REVOKE ALL ON SCHEMA platform FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hmac bytea NOT NULL UNIQUE CHECK (octet_length(email_hmac) = 32),
  password_hash text NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  totp_secret_enc bytea NOT NULL CHECK (octet_length(totp_secret_enc) > 28),
  totp_last_step bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
--> statement-breakpoint
-- Exactly one break-glass account may be active.
CREATE UNIQUE INDEX IF NOT EXISTS platform_operators_single_active_uq ON platform.operators ((true)) WHERE status = 'active';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.operator_sessions (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  operator_id uuid NOT NULL REFERENCES platform.operators(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_operator_sessions_operator_idx ON platform.operator_sessions (operator_id, expires_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.login_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email_hmac bytea NOT NULL,
  client_hash bytea NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('success', 'bad_credentials', 'bad_totp', 'rate_limited', 'disabled', 'not_configured')),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_login_attempts_email_idx ON platform.login_attempts (email_hmac, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_login_attempts_client_idx ON platform.login_attempts (client_hash, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.roles (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z_]{2,40}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO platform.roles (code) VALUES ('super_admin') ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.role_grants (
  user_id text NOT NULL REFERENCES public."user"(id) ON DELETE RESTRICT,
  role_code text NOT NULL REFERENCES platform.roles(code) ON DELETE RESTRICT,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by_operator_id uuid REFERENCES platform.operators(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  revoked_by_operator_id uuid REFERENCES platform.operators(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, role_code)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_role_grants_active_idx ON platform.role_grants (user_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS platform.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_kind text NOT NULL CHECK (actor_kind IN ('platform_admin', 'super_admin', 'script')),
  actor_ref text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  reason text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text,
  request_fingerprint text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_kind, actor_ref, idempotency_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS platform_audit_events_target_idx ON platform.audit_events (target_type, target_id, created_at);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION platform.reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_audit_events_append_only ON platform.audit_events;
--> statement-breakpoint
CREATE TRIGGER platform_audit_events_append_only BEFORE UPDATE OR DELETE ON platform.audit_events
  FOR EACH ROW EXECUTE FUNCTION platform.reject_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_audit_events_no_truncate ON platform.audit_events;
--> statement-breakpoint
CREATE TRIGGER platform_audit_events_no_truncate BEFORE TRUNCATE ON platform.audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_login_attempts_append_only ON platform.login_attempts;
--> statement-breakpoint
CREATE TRIGGER platform_login_attempts_append_only BEFORE UPDATE OR DELETE ON platform.login_attempts
  FOR EACH ROW EXECUTE FUNCTION platform.reject_mutation();
--> statement-breakpoint
DROP TRIGGER IF EXISTS platform_login_attempts_no_truncate ON platform.login_attempts;
--> statement-breakpoint
CREATE TRIGGER platform_login_attempts_no_truncate BEFORE TRUNCATE ON platform.login_attempts
  FOR EACH STATEMENT EXECUTE FUNCTION platform.reject_mutation();
--> statement-breakpoint
-- Server role only. The runtime role never creates or edits the break-glass account (CLI, owner role, does that);
-- it reads it, records the TOTP step and last login, manages sessions, appends attempts and audit rows,
-- and grants/revokes control-plane roles. No DELETE anywhere except expired sessions.
REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT USAGE ON SCHEMA platform TO app_runtime;
    REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM app_runtime;
    GRANT SELECT ON platform.operators TO app_runtime;
    GRANT UPDATE (totp_last_step, last_login_at, updated_at) ON platform.operators TO app_runtime;
    GRANT SELECT, INSERT, UPDATE, DELETE ON platform.operator_sessions TO app_runtime;
    GRANT SELECT, INSERT ON platform.login_attempts TO app_runtime;
    GRANT SELECT ON platform.roles TO app_runtime;
    GRANT SELECT, INSERT ON platform.role_grants TO app_runtime;
    GRANT UPDATE (granted_at, granted_by_operator_id, revoked_at, revoked_by_operator_id) ON platform.role_grants TO app_runtime;
    GRANT SELECT, INSERT ON platform.audit_events TO app_runtime;
  END IF;
END $$;

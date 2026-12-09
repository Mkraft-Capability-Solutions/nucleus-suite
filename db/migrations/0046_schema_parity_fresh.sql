-- 0046 Schema parity for fresh databases (expand-only, idempotent).
--
-- A fresh replay of 0000-0045 differs from the long-lived shared database in exactly one security-relevant way:
-- the payroll profile tables were forced under row-level security by statements that never reached the journal.
-- FORCE ROW LEVEL SECURITY makes the policies apply to the table owner too, so repeating it is harmless on the old database.
ALTER TABLE IF EXISTS payroll_component_definitions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS payroll_profile_components FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE IF EXISTS payroll_profiles FORCE ROW LEVEL SECURITY;

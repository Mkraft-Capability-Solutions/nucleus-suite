-- 0084 Employee master: passport, dependent visas and payout bank currency.
-- Additive and re-runnable (IF NOT EXISTS / guarded constraints), like 0037 which it extends. No new table: the columns
-- live on employees, whose row-level security (ENABLE + FORCE, tenant policy) already covers them.
-- The passport number follows the visa number: AES-256-GCM ciphertext plus its last 4 characters.
-- The visa "last 4" rule is relaxed one way only: a ciphertext still needs its last 4, but the last 4 may be on record
-- without a ciphertext (a number captured as masked, e.g. from an imported file), so the screen can show "•••• 1234".
-- Reversal: DROP the seven columns and restore employees_visa_last4_check from 0037.

ALTER TABLE employees ADD COLUMN IF NOT EXISTS payout_bank_currency char(3);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_number_ciphertext bytea;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_number_last4 varchar(4);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_issuing_country char(2);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_issue_date date;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS passport_expiry_date date;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS dependent_visa_count integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_payout_currency_iso_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_payout_currency_iso_check CHECK (payout_bank_currency IS NULL OR payout_bank_currency ~ '^[A-Z]{3}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_passport_country_iso_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_passport_country_iso_check CHECK (passport_issuing_country IS NULL OR passport_issuing_country ~ '^[A-Z]{2}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_passport_dates_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_passport_dates_check CHECK (
      passport_issue_date IS NULL OR passport_expiry_date IS NULL OR passport_expiry_date > passport_issue_date);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_passport_last4_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_passport_last4_check CHECK (passport_number_ciphertext IS NULL OR passport_number_last4 IS NOT NULL);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_dependent_visa_count_check') THEN
    ALTER TABLE employees ADD CONSTRAINT employees_dependent_visa_count_check CHECK (dependent_visa_count IS NULL OR dependent_visa_count BETWEEN 0 AND 20);
  END IF;
  ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_visa_last4_check;
  ALTER TABLE employees ADD CONSTRAINT employees_visa_last4_check CHECK (visa_number_ciphertext IS NULL OR visa_number_last4 IS NOT NULL);
END $$;

CREATE INDEX IF NOT EXISTS employees_tenant_passport_expiry_idx ON employees (tenant_id, passport_expiry_date) WHERE passport_expiry_date IS NOT NULL;

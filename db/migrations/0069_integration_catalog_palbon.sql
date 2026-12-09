-- PALBON Suites connector in the global integration catalog (same shape as the master-data pack rows).
-- Idempotent: inserted once by its natural code.
INSERT INTO integration_catalog (attributes)
SELECT jsonb_build_object('code', 'INT-PALBON', 'name', 'PALBON Suites', 'title', 'PALBON Suites', 'source', 'master_data', 'status', 'active', 'category', 'suite')
WHERE NOT EXISTS (SELECT 1 FROM integration_catalog WHERE attributes->>'code' = 'INT-PALBON');

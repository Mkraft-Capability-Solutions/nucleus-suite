-- One payslip document per employee per pay period and scope.
-- finalizeRun (src/server/payroll/service.ts) checks the run status and then inserts one payslip document per run member.
-- Two concurrent finalize calls could both pass the check, and a run that held duplicate member rows produced several
-- documents per employee (Nov 2025: 173 employees x 4 copies, removed by scripts/admin/fix-duplicate-documents.ts on
-- 2026-12-08). The document code PAYSLIP-<period>-<employee> is deterministic, so this index makes the second writer fail
-- and roll back its whole transaction instead of storing a copy. Expand-only; requires 0 existing duplicates (verified).
-- Reversal: DROP INDEX IF EXISTS documents_payslip_code_uq;
CREATE UNIQUE INDEX IF NOT EXISTS documents_payslip_code_uq
  ON public.documents (tenant_id, employee_id, (attributes->>'code'))
  WHERE attributes->>'classification' = 'payslip';

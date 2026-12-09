---
paths:
  - "services/api/app/integrations/**"
  - "services/api/app/modules/payroll/**"
  - "src/server/exports/**"
  - "src/server/payroll/{gl,accounting}.ts"
---
# ERP integrations and GL exports


- On payroll finalization, GL exports are produced in three formats: SAP (IDoc/`ACC_DOCUMENT` XML), Oracle NetSuite journal CSV, Tally Prime `<VOUCHER>` XML.
- GL mapping: earnings debit department cost centers; statutory deductions credit liability accounts; net pay credits the clearing account. Mapping is tenant configuration per legal entity.
- **Double entry:** total debits MUST equal total credits (in minor units, per currency) before an export is finalized; otherwise the export fails with a problem detail.
- Exports and outbound calls run via the transactional outbox with retry + backoff before dead-letter; they are idempotent per run and format.
- Outbound hosts are on the cell egress allow-list; credentials come from Secret Manager / env vars, never code.

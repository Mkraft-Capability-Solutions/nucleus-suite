---
paths:
  - "services/api/app/modules/payroll/**"
  - "services/api/app/modules/loans*/**"
  - "services/api/app/core/money.py"
  - "src/server/payroll/**"
  - "src/server/loans/**"
  - "src/server/fnf/**"
  - "src/components/Workspace/PayrollView.js"
  - "src/app/api/v1/payroll*/**"
---
# Payroll engine


Status: payroll logic is live in TypeScript (`src/server/payroll/`, `src/server/loans/`, `src/server/fnf/`) and is ported to Python in Phase 4 after the attendance reference module. Real bank disbursement and statutory filing stay disabled until the deployment phase is approved.

## Rules

- **Money:** Python `Decimal` / integer minor units with an ISO 4217 currency per row; exponent from `currencies.minor_units` (never assume 2 decimals). No floats. Rounding mode per jurisdiction/component; residuals allocated by largest remainder.
- Statutory rules (PF, ESI, PT slabs, TDS old/new regime, Code on Wages) are **effective-dated jurisdiction rule packs**, not constants in code. Rates in this repo's docs are illustrative; the rule pack is authoritative.
- `INV-PAY-01`: Basic + DA ≥ 50 % of CTC — validated before a salary structure is saved.
- What-if CTC calculations use the wage simulator (legacy `src/server/payroll/simulator.ts`); MUST NOT write ad-hoc salary formulas in components.
- Control-room stages (input validation → structure lock → attendance/leave integration → statutory → gross-to-net → exception approval → lock → disbursement file) are a state machine; a locked run is changed only by a reversal/arrears run, never edited.
- Disbursement and bank-file generation MUST be idempotent (Postgres idempotency keys) and audited; open payroll runs are never cached.
- Loans: EMI cannot exceed configured share of net pay; guarantor and approval chain per workflow. EWA and F&F rules live in the LLD.
- Port golden fixtures first and diff TS vs Python output on the same inputs. Run `npx vitest run src/server/payroll src/server/loans` (target: `uv run pytest tests/golden/payroll`).

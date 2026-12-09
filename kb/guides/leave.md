---
paths:
  - "services/api/app/modules/leave/**"
  - "src/server/leave/**"
  - "src/services/leave-*.ts"
  - "src/components/Leave/**"
  - "src/components/Workspace/LeaveView.js"
  - "src/app/api/v1/leave*/**"
---
# Leave system


## Invariants (server-enforced, tested)

- `INV-LEV-01` balance never negative after submission (unless the leave type's policy explicitly allows negative balance).
- `INV-LEV-02` no overlapping approved spans for one employee.
- `INV-SEC-02` no self-approval.
- Balance changes are ledger entries (credit/debit with reason), applied with row locks or guarded atomic updates; never a client-side `setBalance`.

## State machine

`DRAFT → SUBMITTED → PENDING_L1 → PENDING_L2 → APPROVED → COMPLETED`; `PENDING_* → REJECTED`; `APPROVED → CANCELLED` (before start); `APPROVED → WITHDRAWN` (after start, early return); `PENDING_* → EXPIRED` (SLA). Do not invent states; changes go through the LLD.

## Rules

- Sandwich rule, accrual, comp-off FIFO expiry (60 days) and holiday calendars are computed once in the leave service (legacy: `src/services/leave-workflow.ts` + `src/server/leave/`; target: `modules/leave/service.py`). MUST NOT re-implement them in components.
- Leave types, accrual policies and holiday calendars are reference/tenant data (category D) served from the API, not JSON.
- The canonical apply UI is `src/components/Leave/LeaveApplicationDialog.tsx`; extend it, do not create a second form. Entry points (button, assistant, `nucleus:open_leave_apply` event) open this dialog.
- Workbook employee IDs and demo persona IDs are different identifier spaces; never equate them.
- Before changing leave logic run the leave suites (`npx vitest run src/server/leave src/services/leave-workflow.test.ts`; target: `uv run pytest tests/golden/leave`) and port golden fixtures before porting code.

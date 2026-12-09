---
paths:
  - "services/api/app/modules/**/service.py"
  - "services/api/app/modules/**/policies.py"
  - "services/api/app/core/outbox.py"
  - "src/server/workflows/**"
  - "src/server/jobs/**"
---
# Approval workflows


Master workflows (detail in each module LLD): leave, attendance regularization, OT pre-approval, company loan, expense claim, promotion/compensation revision, resignation and exit clearance, job requisition, full & final settlement.

- Each workflow is an explicit state machine with an allowed-transitions table; illegal transitions raise a domain error (409), never silently no-op.
- The approver is checked on the server: assigned approver, valid delegate, or authorized role within data scope. `INV-SEC-02`: an actor never approves their own request.
- **Delegation:** when an approver is on approved leave, items route to the designated deputy or next solid-line manager. Approvers who leave the company have their items reassigned.
- **SLA:** reminders and escalation (skip-level) are scheduled jobs (internal job endpoints), with thresholds as tenant configuration.
- Every transition writes an audit record (actor, role, previous state, new state, timestamp, comment) in the same transaction, and emits an outbox event for notifications. No inline email/SMS.
- Approval actions are idempotent and use `If-Match` to prevent double approval.
- Multi-step side effects across modules use sagas with compensations, not distributed transactions.

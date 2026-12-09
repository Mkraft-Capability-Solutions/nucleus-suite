---
paths:
  - "services/api/app/modules/attendance/**"
  - "src/server/attendance/**"
  - "src/services/timeOfficeEngine.js"
  - "src/components/Workspace/{AttendanceView,AttendanceFAB}.js"
  - "src/app/api/v1/attendance*/**"
---
# Attendance system


Attendance is the **reference module** for the Python platform: its layout, tests and patterns are copied by every other module.

## Invariants

- `INV-ATT-01` punch IN before OUT; reversed pairs are rejected.
- `INV-ATT-02` no two open IN punches without an intervening OUT.
- Duplicate punches (same device, same instant) are idempotent.

## Time rules

- Punch instants are stored as UTC `timestamptz`. Shifts, rosters and holidays are local date/time + IANA zone.
- **Target:** `work_date` is derived from the **shift start in the facility timezone** (`locations.timezone`), not the tenant timezone and not the server zone. Today the legacy code uses `tenantTimezone()` in `src/server/attendance/service.ts` — do not extend that pattern.
- Cross-midnight shifts belong to the day of the IN punch; DST gaps/overlaps follow the edge-case catalog; late/offline device syncs are re-paired.

## Computation

- Pairing (first IN, last OUT, intermediate pairs = gate passes), break deduction, grace, OT (net present − scheduled, capped per jurisdiction) are computed in the attendance service only. MUST NOT recompute in components; `timeOfficeEngine.js` is a client preview.
- Gate pass quota and types (`PERSONAL`, `OFFICIAL_DUTY`) and regularization approval chains are configuration, not constants.
- Regularization after payroll lock is rejected or routed to the post-lock adjustment flow.
- `AttendanceFAB` is the single employee punch control; voice/assistant punches dispatch `nucleus:trigger_punch` to it. Do not add secondary punch buttons.
- Run `npx vitest run src/server/attendance` (target: `uv run pytest tests/golden/attendance`) after any change.

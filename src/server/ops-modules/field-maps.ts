/**
 * Field maps for domain registers (DOMAIN_TABLES in module-store.ts).
 *
 * The generic register screen (OperationalModuleView) renders the registry's columns and fields by name. A domain register
 * reads another module's table, whose columns are named after that table (starts_on, principal_minor, legal_name, ...), so
 * without a map every registry column renders "—". Each entry maps a registry field key or column label to one SQL
 * expression over the source row: `t` is the row, `j` is `to_jsonb(t)` (typed columns and the folded `attributes`).
 * Names are resolved inside the row's own tenant (never across tenants). An expression that yields NULL leaves the value
 * absent, so the screen shows its honest "not recorded" dash only where the database really has nothing.
 *
 * Verified by scripts/audit/ops-module-blank-fields.ts (no fully blank column or field for a mapped register).
 */

/** Text value of a typed column or of an attributes key (typed column first). */
const v = (key: string) => `coalesce(j->>'${key}', j->'attributes'->>'${key}')`;
/** First non-empty of several keys. */
const first = (...keys: string[]) => `coalesce(${keys.map((key) => `nullif(${v(key)}, '')`).join(", ")})`;
const employeeName = (idSql: string) =>
  `(select nullif(trim(coalesce(e2.first_name, '') || ' ' || coalesce(e2.last_name, '')), '') from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.id::text = ${idSql})`;
const employeeLabel = (idSql: string) =>
  `(select nullif(trim(coalesce(e2.first_name, '') || ' ' || coalesce(e2.last_name, '')), '') || ' (' || e2.employee_code || ')' from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.id::text = ${idSql})`;
const named = (table: string, matchSql: string, by: "id" | "code") =>
  `(select coalesce(x.attributes->>'name', x.attributes->>'title', x.attributes->>'code') from ${table} x where x.tenant_id = t.tenant_id::uuid and ${by === "id" ? "x.id::text" : "x.attributes->>'code'"} = ${matchSql} limit 1)`;
/** A department or location given either its id or its code; falls back to the stored code (never invents a name). */
const department = (sql: string) => `coalesce(${named("departments", sql, "id")}, ${named("departments", sql, "code")}, ${sql})`;
const location = (sql: string) => `coalesce(${named("locations", sql, "id")}, ${named("locations", sql, "code")}, ${sql})`;
const legalEntity = (idSql: string) => `(select le.legal_name from legal_entities le where le.tenant_id = t.tenant_id::uuid and le.id::text = ${idSql})`;
/** Minor units to a major-unit amount with the row's currency code (formatting stays with the client). */
const money = (minorSql: string, currencySql = `coalesce(${v("currency")}, ${v("currency_code")}, '')`) =>
  `case when ${minorSql} is null then null else trim(to_char((${minorSql})::numeric / 100, 'FM999999999990.00') || ' ' || ${currencySql}) end`;
const yesNo = (sql: string) => `case when (${sql})::boolean then 'Yes' when (${sql}) is null then null else 'No' end`;
const label = (sql: string) => `initcap(replace(${sql}, '_', ' '))`;
const dateOf = (sql: string) => `left(${sql}, 10)`;
const minutesAsHours = (sql: string) => `case when ${sql} is null then null else to_char((${sql})::numeric / 60, 'FM9999990.0') || ' h' end`;
const range = (fromSql: string, toSql: string) => `nullif(concat_ws(' – ', ${dateOf(fromSql)}, ${dateOf(toSql)}), '')`;
const self = `j->>'employee_id'`;

export type FieldMap = Readonly<Record<string, string>>;

/**
 * Registers whose source is a computed projection rather than a stored table. The SQL must return one row per record with
 * id, tenant_id and the columns the field map reads; it is wrapped as `(<sql>) t`.
 */
export const DOMAIN_SOURCES: Readonly<Record<string, string>> = {
  // Registers that share a table show only their own kind of record (lifecycle_events also holds exit notices).
  policy_acknowledgements: `select * from lifecycle_events where attributes->>'kind' = 'policy_acknowledgement'`,
  probation_confirmation: `select * from lifecycle_events where attributes->>'kind' = 'probation_review'`,
  reconciliation: `select * from reconciliation_items where attributes->>'payrollRun' is not null`,
  contractor_reconciliation: `select * from reconciliation_items where attributes->>'agency' is not null`,
  // Team history: per active employee, attendance, leave and overtime for the current month to date.
  team_history: `select e.id, e.tenant_id, e.id as employee_id, e.status, e.department, e.manager_employee_id,
      date_trunc('month', current_date)::date as from_date, current_date as to_date,
      (select count(*) from attendance_days a where a.tenant_id = e.tenant_id and a.employee_id = e.id
         and a.attendance_date between date_trunc('month', current_date)::date and current_date and a.productive_minutes > 0) as attended_days,
      (select count(*) from attendance_days a where a.tenant_id = e.tenant_id and a.employee_id = e.id
         and a.attendance_date between date_trunc('month', current_date)::date and current_date) as recorded_days,
      (select coalesce(sum(greatest(0, least(r.ends_on, current_date) - greatest(r.starts_on, date_trunc('month', current_date)::date) + 1)), 0)
         from leave_requests r where r.tenant_id = e.tenant_id and r.employee_id = e.id and r.status = 'approved'
          and r.starts_on <= current_date and r.ends_on >= date_trunc('month', current_date)::date) as leave_days,
      (select coalesce(sum(a.payable_ot_minutes), 0) from attendance_days a where a.tenant_id = e.tenant_id and a.employee_id = e.id
         and a.attendance_date between date_trunc('month', current_date)::date and current_date) as ot_minutes,
      e.created_at, e.updated_at
    from employees e where e.status = 'active'`,
};

export const FIELD_MAPS: Readonly<Record<string, FieldMap>> = {
  team_history: {
    team: department(v("department")), fromDate: v("from_date"), toDate: v("to_date"), member: employeeLabel(self),
    "Team member": employeeLabel(self),
    Attendance: `${v("attended_days")} || ' of ' || ${v("recorded_days")} || ' days'`,
    Leave: `${v("leave_days")} || ' days'`,
    Overtime: minutesAsHours(v("ot_minutes")),
  },
  legal_entity: {
    entityCode: v("code"), registeredName: v("legal_name"), entityType: label(v("entity_kind")), cinLlpin: v("cin"), entityPan: v("pan"), tan: v("tan"),
    effectiveFrom: first("effective_from", "effectiveFrom"), "Entity code": v("code"), "Registered name": v("legal_name"), Type: label(v("entity_kind")), PAN: v("pan"),
  },
  location_master: {
    locationCode: v("code"), locationName: first("name", "title"), entityCode: `coalesce((select le.legal_name from legal_entities le where le.tenant_id = t.tenant_id::uuid and le.code = ${v("legal_entity")}), ${v("legal_entity")})`,
    locationType: first("establishment_type", "type"), stateCode: first("state_code", "state"), timeZone: v("timezone"),
    "Location code": v("code"), "Location name": first("name", "title"), "Legal entity": `coalesce((select le.legal_name from legal_entities le where le.tenant_id = t.tenant_id::uuid and le.code = ${v("legal_entity")}), ${v("legal_entity")})`, State: first("state", "state_code"),
  },
  person_record: {
    employeeCode: `(select e2.employee_code from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1)`,
    fullName: first("fullName", "full_name"),
    gender: first("gender"), dateOfBirth: `coalesce(${first("dateOfBirth", "date_of_birth")}, (select e2.date_of_birth::text from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1))`,
    mobile: first("mobile", "phone"), personalEmail: first("personalEmail", "personal_email"), address: first("address", "present_address"),
    emergencyContact: `(select nullif(concat_ws(' · ', e2.emergency_contact_name, e2.emergency_contact_relation, e2.emergency_contact_phone), '') from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1)`,
    ifsc: `(select e2.bank_ifsc from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1)`,
    Employee: `coalesce(${first("fullName", "full_name")}, (select nullif(trim(e2.first_name || ' ' || e2.last_name), '') from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1))`,
    Department: `(select ${department("e2.department")} from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1)`,
    Assignment: `(select nullif(concat_ws(' · ', e2.designation, ${location("e2.location")}), '') from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.person_id = t.id limit 1)`,
  },
  assignment_admin: {
    position: named("positions", v("position_id"), "id"), orgUnit: department(v("department_id")), location: location(v("location_id")),
    designation: `(select e2.designation from employments em join employees e2 on e2.id = em.employee_id where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    payrollGroup: `(select e2.payroll_owner from employments em join employees e2 on e2.id = em.employee_id where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    manager: employeeName(v("manager_employee_id")),
    workerClass: `(select e2.worker_category from employments em join employees e2 on e2.id = em.employee_id where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    effectiveFrom: first("effective_from", "effectiveFrom"), changeReason: label(v("reason")),
    Employee: `(select nullif(trim(e2.first_name || ' ' || e2.last_name), '') || ' (' || e2.employee_code || ')' from employments em join employees e2 on e2.id = em.employee_id where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    Position: named("positions", v("position_id"), "id"), Location: location(v("location_id")),
  },
  position_register: {
    positionCode: first("code", "Position code"), title: first("title", "name"), orgUnit: department(first("department_id", "Org unit")), location: location(first("location_id", "Location")),
    headcount: first("fte", "headcount"), effectiveFrom: first("effective_from", "effectiveFrom", "vacated_on"),
    Position: `nullif(concat_ws(' · ', ${first("code", "Position code")}, ${first("title", "name")}), '')`,
    Incumbent: `coalesce((select nullif(trim(e2.first_name || ' ' || e2.last_name), '') from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.employee_code = ${first("incumbent", "Current incumbent")}), ${first("incumbent", "Current incumbent")}, case when ${first("status", "Status")} ilike 'vacant' then 'Vacant' end)`,
    Vacancy: `case when ${first("status", "Status")} ilike 'vacant' then 'Open' when ${first("status", "Status")} is null then null else 'Filled' end`,
  },
  sanctioned_strength: {
    orgUnit: department(v("department_id")), location: location(v("location_id")), approvalReference: first("approval_reference", "code"),
    Organisation: `nullif(concat_ws(' · ', ${department(v("department_id"))}, ${location(v("location_id"))}), '')`,
    Open: `case when ${v("sanctioned")} is null then null else greatest(0, (${v("sanctioned")})::int - coalesce((${v("filled")})::int, 0))::text end`,
  },
  document_vault: {
    documentType: `(select coalesce(dt.attributes->>'name', dt.attributes->>'title', dt.attributes->>'code') from document_types dt where dt.tenant_id = t.tenant_id::uuid and dt.id::text = ${v("document_type_id")})`,
    expiresOn: `coalesce(${first("expires_at", "expires_on")}, 'No expiry')`,
    file: `(select coalesce(dv.attributes->>'file_name', dv.attributes->>'title') from document_versions dv where dv.tenant_id = t.tenant_id::uuid and dv.document_id = t.id order by dv.created_at desc limit 1)`,
    Document: first("title", "name", "code"), Expiry: `coalesce(${dateOf(first("expires_at", "expires_on"))}, 'No expiry')`,
  },
  attendance_detail: {
    appliedShift: first("detected_shift", "assigned_shift"), reason: first("exception_reason"),
    Date: v("attendance_date"), "Net hours": minutesAsHours(v("productive_minutes")),
  },
  leave_policy_admin: {
    leaveType: `(select string_agg(distinct lp.attributes->>'leave_type', ', ') from leave_policies lp where lp.tenant_id = t.tenant_id::uuid and lp.attributes->>'leave_scheme' = ${v("code")})`,
    accrualPolicy: first("accrual", "frequency", "description"), carryForward: first("carry_forward", "carry_forward_cap"), changeReason: first("change_reason", "description"),
    Policy: first("name", "title", "code"),
    "Leave type": `coalesce((select string_agg(distinct lp.attributes->>'leave_type', ', ') from leave_policies lp where lp.tenant_id = t.tenant_id::uuid and lp.attributes->>'leave_scheme' = ${v("code")}), ${v("leave_type")})`,
  },
  tax_declarations: {
    taxRegime: label(first("taxRegime", "regime")), Regime: label(first("taxRegime", "regime")),
    "Projected TDS": `case when ${v("projected_tds")} is null then null else ${v("projected_tds")} || ' / month' end`,
  },
  salary_simulator: { Employee: first("employee"), Gross: v("gross"), "Take home": v("take_home") },
  bank_disbursement: { Run: v("payrollRun"), "Bank file": v("bank_file"), Total: v("total") },
  assistant_helpdesk: { Request: first("question", "subject"), Channel: v("channel"), Owner: v("owner") },
  policy_acknowledgements: { Acknowledged: `coalesce(${v("acknowledgedOn")}, ${v("status")})` },
  gate_passes: {
    date: first("date", "pass_date"), fromTime: first("from", "from_time"), toTime: first("to", "to_time"), type: label(first("type", "pass_type")), reason: v("reason"),
    Date: first("date", "pass_date"), Minutes: first("minutes", "duration_minutes"),
  },
  leave_requests: {
    leaveType: `coalesce((select coalesce(lt.attributes->>'name', lt.attributes->>'code') from leave_types lt where lt.tenant_id = t.tenant_id::uuid and lt.id::text = ${v("leave_type_id")}), ${v("leave_type")})`,
    fromDate: v("starts_on"), toDate: v("ends_on"), numberOfDays: first("requested_days", "days_applied"), contact: first("contact", "contact_during_leave"),
    Dates: range(v("starts_on"), v("ends_on")),
    "Leave type": `coalesce((select coalesce(lt.attributes->>'name', lt.attributes->>'code') from leave_types lt where lt.tenant_id = t.tenant_id::uuid and lt.id::text = ${v("leave_type_id")}), ${v("leave_type")})`,
  },
  leave_ledger: {
    asAtDate: first("effective_date", "effectiveFrom"),
    leaveType: `coalesce((select coalesce(lt.attributes->>'name', lt.attributes->>'code') from leave_types lt where lt.tenant_id = t.tenant_id::uuid and lt.id::text = ${v("leave_type_id")}), ${v("leave_type")})`,
    "Leave type": `coalesce((select coalesce(lt.attributes->>'name', lt.attributes->>'code') from leave_types lt where lt.tenant_id = t.tenant_id::uuid and lt.id::text = ${v("leave_type_id")}), ${v("leave_type")})`,
    Credit: `case when ${v("kind")} in ('credit', 'accrual', 'grant', 'opening') then ${v("days")} when ${v("kind")} is null then null else '0' end`,
    Debit: `case when ${v("kind")} in ('debit', 'availed', 'lapse', 'encash') then ${v("days")} when ${v("kind")} is null then null else '0' end`,
    Balance: `(select (sum(case when x.attributes->>'kind' in ('credit', 'accrual', 'grant', 'opening') then (x.attributes->>'days')::numeric else -(x.attributes->>'days')::numeric end))::text
      from leave_ledger_entries x where x.tenant_id = t.tenant_id::uuid and x.employee_id = t.employee_id and x.leave_type_id is not distinct from t.leave_type_id
        and x.attributes->>'days' ~ '^[-0-9.]+$' and (x.attributes->>'effective_date', x.id::text) <= (${v("effective_date")}, t.id::text))`,
  },
  payroll_runs: {
    entity: `(select le.legal_name from pay_groups pg join legal_entities le on le.id = pg.legal_entity_id where pg.tenant_id = t.tenant_id::uuid and pg.id::text = ${v("pay_group_id")})`,
    payrollGroup: named("pay_groups", v("pay_group_id"), "id"),
  },
  pre_payroll_audit: {
    payrollRun: `(select pr.period || ' · ' || pr.scope from payroll_runs pr where pr.tenant_id = t.tenant_id::uuid and pr.id::text = ${v("payroll_run_id")})`,
    severity: first("severity"), owner: first("owner", "resolution_owner"), resolution: first("resolution", "waiver_reason"),
    Finding: `nullif(concat_ws(' · ', ${v("rule_code")}, ${first("message", "summary")}), '')`, Owner: first("owner", "resolution_owner"),
  },
  payslips: {
    employee: `(select nullif(trim(e2.first_name || ' ' || e2.last_name), '') || ' (' || e2.employee_code || ')' from payroll_run_employees re join employees e2 on e2.id = re.employee_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")})`,
    payrollRun: `(select pr.period || ' · ' || pr.scope from payroll_run_employees re join payroll_runs pr on pr.id = re.payroll_run_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")})`,
    Employee: `(select nullif(trim(e2.first_name || ' ' || e2.last_name), '') || ' (' || e2.employee_code || ')' from payroll_run_employees re join employees e2 on e2.id = re.employee_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")})`,
    // The run is the source of the figures, so its period is the payslip's period.
    period: `(select pr.period from payroll_run_employees re join payroll_runs pr on pr.id = re.payroll_run_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")})`,
    "Pay period": `(select pr.period from payroll_run_employees re join payroll_runs pr on pr.id = re.payroll_run_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")})`,
    /** Linked document: the PDF is rendered from the run at /api/v1/documents/library/{id}/file. */
    documentId: v("document_id"),
    "Net pay": money(`(j->'attributes'->'totals'->>'net_minor')`, `coalesce(j->'attributes'->'totals'->>'currency', (select pr.currency from payroll_run_employees re join payroll_runs pr on pr.id = re.payroll_run_id where re.tenant_id = t.tenant_id::uuid and re.id::text = ${v("payroll_run_employee_id")}), '')`),
  },
  loans_advances: {
    purpose: first("purpose", "product"), principal: money(v("principal_minor")), tenureMonths: first("tenure_months", "tenureMonths"),
    guarantorOne: `(select ${employeeName("g.guarantor_employee_id::text")} from loan_guarantors g where g.tenant_id = t.tenant_id::uuid and g.loan_id = t.id order by g.sequence, g.created_at limit 1)`,
    guarantorTwo: `(select ${employeeName("g.guarantor_employee_id::text")} from loan_guarantors g where g.tenant_id = t.tenant_id::uuid and g.loan_id = t.id order by g.sequence, g.created_at offset 1 limit 1)`,
    Principal: money(v("principal_minor")), Outstanding: money(v("outstanding_minor")),
  },
  obligation_calendar: {
    obligation: first("name", "title"), owner: `coalesce(${first("owner", "owner_name")}, ${legalEntity(v("legal_entity_id"))})`,
    Obligation: `nullif(concat_ws(' · ', ${first("name", "title")}, ${v("period")}), '')`, Owner: `coalesce(${first("owner", "owner_name")}, ${legalEntity(v("legal_entity_id"))})`,
  },
  compensatory_off: {
    workedDate: v("earned_on"), dayType: first("day_type", "dayType"), hoursWorked: first("hours_worked", "hours"), creditDays: v("days"),
    otClaimedFlag: yesNo(first("overtime_claimed", "ot_claimed")), creditExpiry: v("expires_on"),
    approverIdDecisionDecisionRemarks: `nullif(concat_ws(' · ', ${label(first("workflow_status", "status"))}, ${v("approver_name")}), '')`,
    "Worked date": v("earned_on"), "Day type": first("day_type", "dayType"), "Hours worked": first("hours_worked", "hours"), "Credit claimed": `${v("days")} || ' day(s)'`, "Reason for working": v("reason"),
  },
  resignation_exit: {
    exitType: label(v("separation_type")), resignationDate: v("resigned_on"), exitReasonCategory: label(first("reason_category", "separation_type")), exitReasonDetail: v("reason"),
    noticePeriodDays: v("notice_days"), requestedLwd: first("requested_last_working_day", "last_working_day"), approvedLwd: v("last_working_day"),
    clearanceInitiated: `case when exists (select 1 from clearance_items ci where ci.tenant_id = t.tenant_id::uuid and ci.offboarding_case_id = t.id) then 'Yes' else 'No' end`,
    "Exit type": label(v("separation_type")), "Resignation date": v("resigned_on"), "Reason category": label(first("reason_category", "separation_type")), "Reason detail": v("reason"),
    "Notice period applicable": `${v("notice_days")} || ' days'`,
  },
  clearance_board: {
    employee: first("leaver"), department: label(v("owner")), recoveryAmount: first("recovery_amount"), waiverReason: first("waiver_reason"),
  },
  employee_home: {
    action: v("title"), context: label(v("type")), requestedAt: dateOf(v("created_at")),
    Action: v("title"), Context: label(v("type")), Updated: dateOf(v("updated_at")),
    Status: `case when (${v("expires_at")})::timestamptz < now() then 'Expired' else 'Active' end`,
  },
  announcement_management: {
    audience: `coalesce(${employeeName(v("target_employee_id"))}, 'All employees')`, channel: `'In-app'`, publishAt: dateOf(v("created_at")),
    Announcement: v("title"), Audience: `coalesce(${employeeName(v("target_employee_id"))}, 'All employees')`, Channel: `'In-app'`,
    Status: `case when (${v("expires_at")})::timestamptz < now() then 'Expired' else 'Published' end`,
  },
  requisitions: {
    type: label(first("requisition_type", "type")), position: first("title", "name"), orgUnit: department(v("department")), overrideReason: first("override_reason"),
    Requisition: first("code", "title"), Position: first("title", "name"),
    Headroom: `(select (sum((m.attributes->>'sanctioned')::int) - sum(coalesce((m.attributes->>'filled')::int, 0)))::text from manpower_plan_lines m where m.tenant_id = t.tenant_id::uuid and m.attributes->>'sanctioned' ~ '^[0-9]+$')`,
  },
  shift_master: {
    shiftCode: v("code"), shiftName: first("name", "title"), shiftGroup: label(v("group")), startTime: v("start"), endTime: v("end"),
    crossesMidnight: yesNo(v("crosses_midnight")), shiftHours: minutesAsHours(v("duration_min")), halfDayBelowMinutes: v("half_day_below_min"),
    absentBelowMinutes: v("absent_below_min"), graceMinutes: first("grace_in_min", "grace_minutes"),
    "Shift code": v("code"), "Shift name": first("name", "title"), "Shift group": label(v("group")), "Start time": v("start"), "End time": v("end"),
  },
  access_scope: {
    principal: `(select coalesce(${employeeName("m.employee_id::text")}, m.role) from memberships m where m.tenant_id = t.tenant_id::uuid and m.id = t.membership_id)`,
    role: `(select m.role from memberships m where m.tenant_id = t.tenant_id::uuid and m.id = t.membership_id)`,
    effectiveFrom: dateOf(v("valid_from")),
    Principal: `(select coalesce(${employeeName("m.employee_id::text")}, m.role) from memberships m where m.tenant_id = t.tenant_id::uuid and m.id = t.membership_id)`,
    Scope: `nullif(concat_ws(' · ', ${label(v("resource_type"))}, ${v("resource_id")}), '')`,
    Status: `case when t.revoked_at is not null then 'Revoked' when t.expires_at < now() then 'Expired' else 'Active' end`,
    "Effective from": range(v("valid_from"), v("expires_at")),
  },
  recompute_monitor: {
    employeeScope: `coalesce(j->'payload'->>'scope', j->'payload'->>'employee_id', j->'payload'->>'reason')`,
    fromDate: `coalesce(j->'payload'->>'from', ${dateOf(v("available_at"))})`, toDate: `coalesce(j->'payload'->>'to', ${dateOf(v("completed_at"))})`,
    reason: `j->'payload'->>'reason'`,
    Job: label(`replace(${v("task_type")}, '.', ' ')`), Scope: `coalesce(j->'payload'->>'scope', j->'payload'->>'reason')`,
    Delta: `${v("attempts")} || ' / ' || ${v("max_attempts")}`,
  },
  gl_mapping: {
    payComponent: named("pay_components", v("pay_component_id"), "id"),
    ledgerAccount: `nullif(concat_ws(' / ', ${named("gl_accounts", v("debit_account_id"), "id")}, ${named("gl_accounts", v("credit_account_id"), "id")}), '')`,
    costCentreSource: named("cost_centers", v("cost_center_id"), "id"),
    Component: named("pay_components", v("pay_component_id"), "id"),
    "GL account": `nullif(concat_ws(' / ', ${named("gl_accounts", v("debit_account_id"), "id")}, ${named("gl_accounts", v("credit_account_id"), "id")}), '')`,
    Dimension: named("cost_centers", v("cost_center_id"), "id"),
  },
  recognition_register: {
    nominee: employeeLabel(v("recipient_employee_id")), programme: named("recognition_programs", v("recognition_program_id"), "id"),
    citation: first("note", "citation"), awardValue: label(first("award_type")),
    Nominee: employeeLabel(v("recipient_employee_id")), Programme: named("recognition_programs", v("recognition_program_id"), "id"), Award: label(first("award_type")),
  },
  referrals: {
    candidate: `(select coalesce(nullif(trim(concat_ws(' ', c.attributes->>'first_name', c.attributes->>'last_name')), ''), c.attributes->>'name', c.attributes->>'full_name') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id = t.candidate_id)`,
    referrer: employeeLabel(v("referrer_employee_id")), relationship: first("relationship"),
    Candidate: `(select coalesce(nullif(trim(concat_ws(' ', c.attributes->>'first_name', c.attributes->>'last_name')), ''), c.attributes->>'name', c.attributes->>'full_name') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id = t.candidate_id)`,
    Referrer: employeeLabel(v("referrer_employee_id")),
    Stage: `coalesce((select initcap(replace(coalesce(a.attributes->>'stage', a.attributes->>'status'), '_', ' ')) from applications a where a.tenant_id = t.tenant_id::uuid and a.id = t.application_id), ${label(first("stage", "status"))})`,
  },
  joining_chain: {
    employee: employeeLabel(self), joiningDate: `(select e2.joining_date::text from employees e2 where e2.tenant_id = t.tenant_id::uuid and e2.id = t.employee_id)`,
    owner: first("owner", "owner_name"), blocker: first("blocker", "blocker_notes"),
    Joiner: employeeLabel(self), Readiness: label(first("readiness", "workflow_status", "status")), Owner: first("owner", "owner_name"),
  },
  overtime_register: {
    attendanceDate: `coalesce(${first("date", "attendance_date")}, (select ae.attributes->>'date' from attendance_entries ae where ae.tenant_id = t.tenant_id::uuid and ae.id::text = ${v("attendance_entry_id")}))`,
    minutes: first("minutes", "approved_minutes"), multiplier: first("multiplier"),
    payRun: `(select pr.period || ' · ' || pr.scope from payroll_runs pr where pr.tenant_id = t.tenant_id::uuid and pr.id::text = ${v("paid_payroll_run_id")})`,
    Date: first("date", "attendance_date"), Overtime: minutesAsHours(first("minutes", "approved_minutes")),
    Run: `coalesce((select pr.period from payroll_runs pr where pr.tenant_id = t.tenant_id::uuid and pr.id::text = ${v("paid_payroll_run_id")}), (select pp.attributes->>'period' from pay_periods pp where pp.tenant_id = t.tenant_id::uuid and pp.id::text = ${v("earned_pay_period_id")}), left(${first("date", "attendance_date")}, 7))`,
  },
  attendance_exceptions: {
    attendanceDate: first("date", "attendance_date"), exceptionType: label(v("exception_type")), resolution: first("resolution", "resolution_notes"),
    Exception: `nullif(concat_ws(' · ', ${label(v("exception_type"))}, ${v("detail")}), '')`,
    Age: `case when ${first("date", "attendance_date")} is null then null else (current_date - (${first("date", "attendance_date")})::date)::text end`,
  },
  asset_register: {
    assetTag: `(select coalesce(a.attributes->>'asset_tag', a.attributes->>'code') from asset_catalog a where a.tenant_id = t.tenant_id::uuid and a.id::text = ${v("asset_id")})`,
    assetType: `(select coalesce(a.attributes->>'name', a.attributes->>'type', a.attributes->>'title') from asset_catalog a where a.tenant_id = t.tenant_id::uuid and a.id::text = ${v("asset_id")})`,
    employee: employeeLabel(self), condition: label(first("condition")), returnedOn: first("returned_on", "returnedOn"),
    Asset: `(select nullif(concat_ws(' · ', coalesce(a.attributes->>'asset_tag', a.attributes->>'code'), coalesce(a.attributes->>'name', a.attributes->>'title')), '') from asset_catalog a where a.tenant_id = t.tenant_id::uuid and a.id::text = ${v("asset_id")})`,
    Holder: employeeLabel(self), Condition: label(first("condition")),
  },
  letters_register: {
    template: named("letter_templates", v("letter_template_id"), "id"), effectiveDate: first("effective_date", "effectiveFrom", "issued_on"), approver: first("approver", "approver_name"),
    Letter: `coalesce(${named("letter_templates", v("letter_template_id"), "id")}, ${first("title", "name")})`, Version: first("version", "current_version"),
  },
  check_in_out: {
    employee: `(select ${employeeLabel("d.employee_id::text")} from attendance_days d where d.tenant_id = t.tenant_id::uuid and d.id = t.attendance_day_id)`,
    punchType: label(v("type")), punchedAt: v("punched_at"), source: label(v("source")), locationEvidence: v("device_reference"),
    Employee: `(select ${employeeLabel("d.employee_id::text")} from attendance_days d where d.tenant_id = t.tenant_id::uuid and d.id = t.attendance_day_id)`,
    Punch: `nullif(concat_ws(' · ', ${label(v("type"))}, to_char((${v("punched_at")})::timestamptz, 'YYYY-MM-DD HH24:MI')), '')`,
    Status: `(select initcap(replace(d.status, '_', ' ')) from attendance_days d where d.tenant_id = t.tenant_id::uuid and d.id = t.attendance_day_id)`,
  },
  my_attendance: {
    fromDate: v("attendance_date"), toDate: v("attendance_date"), employee: employeeLabel(self),
    Date: v("attendance_date"), "Net hours": minutesAsHours(v("productive_minutes")), Overtime: minutesAsHours(v("payable_ot_minutes")),
  },
  full_and_final: {
    employee: `(select ${employeeLabel("em.employee_id::text")} from employments em where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    lastWorkingDay: `(select coalesce(oc.attributes->>'last_working_day', oc.attributes->>'effectiveFrom') from offboarding_cases oc where oc.tenant_id = t.tenant_id::uuid and oc.id::text = ${v("offboarding_case_id")})`,
    payrollRun: `(select pr.period || ' · ' || pr.scope from payroll_runs pr where pr.tenant_id = t.tenant_id::uuid and pr.id::text = ${v("payroll_run_id")})`,
    recoveryAmount: money(first("recovery_minor"), `'INR'`), approvalReference: first("approval_reference", "code"),
    Leaver: `(select ${employeeLabel("em.employee_id::text")} from employments em where em.tenant_id = t.tenant_id::uuid and em.id::text = ${v("employment_id")})`,
    "Blocking items": `(select count(*)::text from clearance_items ci where ci.tenant_id = t.tenant_id::uuid and ci.offboarding_case_id::text = ${v("offboarding_case_id")} and (ci.attributes->>'blocking')::boolean and coalesce(ci.attributes->>'status', '') <> 'cleared')`,
    "Net settlement": money(v("net_payable_minor"), `coalesce(${v("currency")}, 'INR')`),
  },
  pay_component_master: {
    componentCode: v("code"), payslipLabel: v("payslip_label"), componentType: label(v("kind")), calcMethod: label(v("calculation_method")),
    percentOfComponent: label(v("percentage_of")), percentValue: v("percentage_value"), formulaExpression: v("formula"), roundingRule: label(v("rounding")),
    prorateOnAttendance: yesNo(v("prorated_on_attendance")), prorationBasis: label(v("proration_basis")), inPfWage: yesNo(v("part_of_pf_wage")), inEsiWage: yesNo(v("part_of_esi_wage")),
    inGratuityWage: yesNo(v("part_of_gratuity_wage")), inBonusWage: yesNo(v("part_of_bonus_wage")), inWageFloorTest: yesNo(v("counts_toward_wage_floor")),
    isTaxable: yesNo(v("taxable")), exemptionSection: label(v("exemption_section")), printWhenZero: yesNo(v("print_on_payslip_when_zero")), displaySequence: v("payslip_sequence"),
    "Component code": v("code"), "Component name": first("name", "title"), "Payslip label": v("payslip_label"), Type: label(v("kind")), "Calculation method": label(v("calculation_method")),
  },
  candidate_application: {
    name: `(select coalesce(nullif(trim(concat_ws(' ', c.attributes->>'first_name', c.attributes->>'last_name')), ''), c.attributes->>'name', c.attributes->>'full_name') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    mobileEmail: `(select nullif(concat_ws(' / ', c.attributes->>'phone', c.attributes->>'email'), '') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    currentLocation: `(select coalesce(c.attributes->>'location', c.attributes->>'city') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    sourceChannel: `(select initcap(replace(c.attributes->>'source', '_', ' ')) from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    totalExperience: `(select c.attributes->>'experience_years' from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    requisitionId: v("requisition_code"), stage: label(v("stage")), rejectionReason: first("rejection_reason"),
    consentGivenConsentOn: `case when (${v("consent")})::boolean then coalesce(${v("applied_on")}, 'Yes') end`,
    "Full name": `(select coalesce(nullif(trim(concat_ws(' ', c.attributes->>'first_name', c.attributes->>'last_name')), ''), c.attributes->>'name', c.attributes->>'full_name') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    "Mobile / email": `(select nullif(concat_ws(' / ', c.attributes->>'phone', c.attributes->>'email'), '') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    "Current location": `(select coalesce(c.attributes->>'location', c.attributes->>'city') from candidates c where c.tenant_id = t.tenant_id::uuid and c.id::text = ${v("candidate_id")})`,
    Status: label(v("stage")),
  },
  learning_paths: {
    learningPath: first("name", "title"), "Learning path": first("name", "title"), "Due date": first("due_date", "dueDate"), Progress: first("progress", "completion"),
  },
};

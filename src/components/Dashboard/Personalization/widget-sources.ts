/**
 * Personal dashboard widget sources: which existing authenticated, tenant-scoped API feeds each data widget, and the
 * pure transformers that turn those payloads into rows. Nothing here invents a value: a missing source yields an
 * explicit empty / unavailable / unlinked view, never a placeholder figure. Pure module (no React, no fetch).
 */

export const WIDGET_NS = 'components.Dashboard.Personalization.Widgets';

export type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;
export type Formatter = {
    t: Translate;
    locale: string;
    /** ISO date (YYYY-MM-DD) of "today" for the viewer; injected so transformers stay deterministic in tests. */
    today: string;
    /** Localized label for a recorded candidate stage (falls back to the recorded value). */
    stageLabel: (stage: string) => string;
};

export type ListRow = { key: string; label: string; detail?: string; status?: string; count?: number };
export type BarRow = { key: string; label: string; value: number; total: number; caption: string };
export type MetricRow = { key: string; label: string; value: string; unit: string };
export type EmptyReason = 'none' | 'unlinked' | 'unavailable';
export type WidgetView =
    | { kind: 'list'; rows: ListRow[] }
    | { kind: 'bars'; rows: BarRow[] }
    | { kind: 'metrics'; rows: MetricRow[] }
    | { kind: 'empty'; reason: EmptyReason; message: string };

export type SourceInput = { primary: unknown; follow: unknown };
export type WidgetSource = {
    /** GET path of an existing /api/v1 route; the server enforces tenant scope and permission. */
    primary: string | null;
    /** Optional second read that needs a value from the primary payload (e.g. the caller's employee id). */
    follow?: (primary: unknown) => string | null;
    transform: (input: SourceInput, fmt: Formatter) => WidgetView;
};

/* ----------------------------------------------------------------------------------------------- narrowing helpers */

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    return Number.isFinite(parsed) ? parsed : null;
};

/* ------------------------------------------------------------------------------------------------------ formatting */

export function formatNumber(value: number, locale: string): string {
    return new Intl.NumberFormat(locale).format(value);
}

/** Date-only values (YYYY-MM-DD) are calendar dates: format them in UTC so they never shift a day. */
export function formatDate(value: string | null, locale: string): string | null {
    if (!value) return null;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', ...(dateOnly ? { timeZone: 'UTC' } : {}) }).format(date);
}

/** A pay period such as 2026-10 as a localized month and year; other shapes are shown as recorded. */
export function formatPeriod(value: string, locale: string): string {
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match) return value;
    return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)));
}

/** Minor units → localized currency, using the currency's own fraction digits (never a fixed /100). */
export function formatMinor(minor: number, currency: string, locale: string): string | null {
    try {
        const format = new Intl.NumberFormat(locale, { style: 'currency', currency });
        const digits = format.resolvedOptions().maximumFractionDigits ?? 0;
        return format.format(minor / 10 ** digits);
    } catch {
        return null;
    }
}

export function formatClock(iso: string | null, locale: string, timeZone: string | null): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    try {
        return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(date);
    } catch {
        return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date);
    }
}

/** Recorded machine statuses get a localized label when one exists; otherwise the recorded value, readably spaced. */
export function statusLabel(raw: unknown, t: Translate): string | null {
    const value = text(raw);
    if (!value) return null;
    const normalized = value.toLowerCase().replace(/[\s-]+/g, '_');
    const readable = value.replace(/[_-]+/g, ' ');
    return t(`status_${normalized}`, readable.charAt(0).toUpperCase() + readable.slice(1));
}

const empty = (reason: EmptyReason, message: string): WidgetView => ({ kind: 'empty', reason, message });

/* --------------------------------------------------------------------------------------------- GET /api/v1/home */

type HomeSummary = { headcount: number | null; openPositions: number | null; pendingLeave: number | null; applications: number | null; unreadNotifications: number | null };

function homeParts(payload: unknown) {
    const data = rec(payload);
    const sources = list(data.unavailableSources).map(rec);
    const unavailable = new Set(sources.map((source) => text(source.name)).filter((name): name is string => !!name));
    // Only a refusal is "not available for your role"; a source that failed to load (reason "error") is a load error.
    // Older payloads without a reason are treated as refusals.
    const forbidden = new Set(sources.filter((source) => source.reason !== 'error').map((source) => text(source.name)).filter((name): name is string => !!name));
    const summary = rec(data.summary);
    // A source the caller may not read comes back as a zero fallback; report it as unavailable instead of 0.
    const pick = (field: string, source: string) => (unavailable.has(source) ? null : num(summary[field]));
    const counts: HomeSummary = {
        headcount: pick('headcount', 'workforce'),
        openPositions: pick('openPositions', 'workforce'),
        pendingLeave: pick('pendingLeave', 'leave'),
        applications: pick('applications', 'applications'),
        unreadNotifications: pick('unreadNotifications', 'notifications'),
    };
    return { data, unavailable, forbidden, summary, counts };
}

/** A home feed the caller may not read (refusal) or that failed to load (error): never a placeholder figure. */
function unavailableView(refused: boolean, fmt: Formatter): WidgetView {
    return refused
        ? empty('unavailable', fmt.t('forbidden', 'This information is not available for your role.'))
        : empty('none', fmt.t('error', 'This card could not be loaded.'));
}

export function toHrPriorities(payload: unknown, fmt: Formatter): WidgetView {
    const { data, unavailable, counts } = homeParts(payload);
    const compliance = rec(data.compliance);
    const complianceDue = unavailable.has('compliance') ? null : num(compliance.requiringAttention);
    const unknown = fmt.t('value_unavailable', 'Not available');
    const show = (value: number | null) => (value === null ? unknown : formatNumber(value, fmt.locale));
    const rows: ListRow[] = [
        { key: 'pending-leave', label: fmt.t('priority_pending_leave', 'Leave requests awaiting a decision'), detail: fmt.t('priority_pending_leave_detail', 'Review the leave queue'), status: show(counts.pendingLeave) },
        { key: 'compliance', label: fmt.t('priority_compliance', 'Compliance obligations needing attention'), detail: fmt.t('priority_compliance_detail', 'Filings and evidence not yet complete'), status: show(complianceDue) },
        { key: 'open-positions', label: fmt.t('priority_open_positions', 'Open positions'), detail: fmt.t('priority_open_positions_detail', 'Roles still to be filled'), status: show(counts.openPositions) },
        { key: 'applications', label: fmt.t('priority_applications', 'Candidate applications'), detail: fmt.t('priority_applications_detail', 'Applications across all postings'), status: show(counts.applications) },
        { key: 'notifications', label: fmt.t('priority_notifications', 'Unread notifications'), detail: fmt.t('priority_notifications_detail', 'Messages waiting in your inbox'), status: show(counts.unreadNotifications) },
    ];
    return { kind: 'list', rows };
}

export function toHrApprovals(payload: unknown, fmt: Formatter): WidgetView {
    const { data, unavailable, forbidden } = homeParts(payload);
    if (unavailable.has('leave')) return unavailableView(forbidden.has('leave'), fmt);
    const rows = list(data.attention).map(rec).filter((item) => item.domain === 'leave').map((item, index): ListRow => {
        const days = num(item.days);
        const date = formatDate(text(item.date), fmt.locale);
        const detail = days !== null && date
            ? fmt.t('approval_leave_detail', 'Days requested: {days} · starts {date}', { days: formatNumber(days, fmt.locale), date })
            : date ? fmt.t('approval_leave_starts', 'Starts {date}', { date }) : undefined;
        return { key: text(item.id) ?? `leave-${index}`, label: text(item.subject) ?? fmt.t('approval_unnamed', 'Employee not named'), detail, status: statusLabel(item.status, fmt.t) ?? undefined };
    });
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('approvals_empty', 'No leave requests are waiting for a decision.'));
}

export function toHiringPipeline(payload: unknown, fmt: Formatter): WidgetView {
    const { data, unavailable, forbidden } = homeParts(payload);
    if (unavailable.has('applications')) return unavailableView(forbidden.has('applications'), fmt);
    const stages = Object.entries(rec(data.hiringStages)).map(([stage, count]) => [stage, num(count) ?? 0] as const).filter(([, count]) => count > 0);
    const total = stages.reduce((sum, [, count]) => sum + count, 0);
    if (!total) return empty('none', fmt.t('pipeline_empty', 'No candidate applications yet.'));
    const rows = [...stages].sort((a, b) => b[1] - a[1]).map(([stage, count]): BarRow => ({
        key: stage, label: fmt.stageLabel(stage), value: count, total,
        caption: fmt.t('of_total', '{value} of {total}', { value: formatNumber(count, fmt.locale), total: formatNumber(total, fmt.locale) }),
    }));
    return { kind: 'bars', rows };
}

export function toPayrollStatus(payload: unknown, fmt: Formatter): WidgetView {
    const { data, unavailable, forbidden } = homeParts(payload);
    if (unavailable.has('payroll')) return unavailableView(forbidden.has('payroll'), fmt);
    const run = data.latestPayroll ? rec(data.latestPayroll) : null;
    if (!run) return empty('none', fmt.t('payroll_empty', 'No payroll run has been created yet.'));
    const currency = text(run.currency);
    const money = (field: string) => {
        const minor = num(run[field]);
        return minor !== null && currency ? formatMinor(minor, currency, fmt.locale) : null;
    };
    const period = text(run.period);
    const employees = num(run.employee_count);
    const rows: ListRow[] = [];
    if (period) rows.push({ key: 'period', label: fmt.t('payroll_period', 'Pay period'), status: formatPeriod(period, fmt.locale) });
    const status = statusLabel(run.status, fmt.t);
    if (status) rows.push({ key: 'status', label: fmt.t('payroll_status', 'Run status'), status });
    if (employees !== null) rows.push({ key: 'employees', label: fmt.t('payroll_employees', 'Employees in run'), status: formatNumber(employees, fmt.locale) });
    const gross = money('gross_minor');
    if (gross) rows.push({ key: 'gross', label: fmt.t('payroll_gross', 'Gross pay'), status: gross });
    const net = money('net_minor');
    if (net) rows.push({ key: 'net', label: fmt.t('payroll_net', 'Net pay'), status: net });
    const finalized = formatDate(text(run.finalized_at), fmt.locale);
    if (finalized) rows.push({ key: 'finalized', label: fmt.t('payroll_finalized', 'Finalized on'), status: finalized });
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('payroll_empty', 'No payroll run has been created yet.'));
}

/* ------------------------------------------------------------------------------------------------------ learning */

export function toCourseCompletion(payload: unknown, fmt: Formatter): WidgetView {
    const rows = list(rec(payload).courses).map(rec).map((course): BarRow | null => {
        const cohort = rec(course.cohort);
        const enrolled = num(cohort.enrolled) ?? 0;
        const completed = num(cohort.completed) ?? 0;
        const label = text(course.title) ?? text(course.code);
        if (!label || enrolled <= 0) return null;
        return {
            key: text(course.id) ?? label, label, value: completed, total: enrolled,
            caption: fmt.t('learning_completed', '{completed} of {enrolled} completed', { completed: formatNumber(completed, fmt.locale), enrolled: formatNumber(enrolled, fmt.locale) }),
        };
    }).filter((row): row is BarRow => row !== null).sort((a, b) => b.total - a.total);
    return rows.length ? { kind: 'bars', rows } : empty('none', fmt.t('learning_empty', 'No courses have enrollments yet.'));
}

export function toMyLearning(payload: unknown, fmt: Formatter): WidgetView {
    // Per-learner percentages are not tracked (the API returns null), so the queue is shown as states, not bars.
    const rows = list(rec(payload).items).map(rec).map((item, index): ListRow => {
        const due = rec(item.due);
        const dueDate = formatDate(text(due.dueDate), fmt.locale);
        const completed = formatDate(text(item.completedOn), fmt.locale);
        const detail = completed
            ? fmt.t('learning_completed_on', 'Completed {date}', { date: completed })
            : dueDate ? fmt.t('learning_due', 'Due {date}', { date: dueDate }) : fmt.t('learning_no_due', 'No due date');
        return { key: text(item.id) ?? `learning-${index}`, label: text(item.courseTitle) ?? text(item.courseCode) ?? fmt.t('learning_untitled', 'Untitled course'), detail, status: statusLabel(item.state, fmt.t) ?? undefined };
    });
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('my_learning_empty', 'You have no learning assigned.'));
}

/* --------------------------------------------------------------------------------------------- leave & my day */

/** GET /api/v1/leave/context → the caller's linked employee id, or null. */
export function linkedEmployeeId(payload: unknown): string | null {
    return text(rec(rec(payload).employee).id);
}

export function toMyLeave(input: SourceInput, fmt: Formatter): WidgetView {
    if (!linkedEmployeeId(input.primary)) return empty('unlinked', fmt.t('unlinked', 'Your account is not linked to an employee profile, so personal figures are not available.'));
    const unit = fmt.t('unit_days', 'days');
    const rows = list(input.follow).map(rec).map((card): MetricRow | null => {
        const available = num(card.available);
        const label = text(card.leaveTypeName) ?? text(card.leaveType);
        return available === null || !label ? null : { key: text(card.leaveType) ?? label, label, value: formatNumber(available, fmt.locale), unit };
    }).filter((row): row is MetricRow => row !== null);
    return rows.length ? { kind: 'metrics', rows } : empty('none', fmt.t('my_leave_empty', 'No leave balances have been allocated to you.'));
}

const OPEN_LEAVE = new Set(['pending', 'pending_approval', 'submitted', 'requested', 'validated', 'approved']);

export function toMyDay(input: SourceInput, fmt: Formatter): WidgetView {
    const day = rec(input.primary);
    if (!text(day.employeeId)) return empty('unlinked', fmt.t('unlinked', 'Your account is not linked to an employee profile, so personal figures are not available.'));
    const timezone = text(day.timezone);
    const rows: ListRow[] = [];
    const shift = day.shift ? rec(day.shift) : null;
    const start = text(shift?.startsAt);
    const end = text(shift?.endsAt);
    rows.push(shift && (start || text(shift.name))
        ? { key: 'shift', label: fmt.t('day_shift', 'Shift'), detail: text(shift.name) ?? undefined, status: start && end ? fmt.t('day_shift_hours', '{start}–{end}', { start: start.slice(0, 5), end: end.slice(0, 5) }) : start?.slice(0, 5) }
        : { key: 'shift', label: fmt.t('day_shift', 'Shift'), detail: fmt.t('day_no_shift', 'No shift assigned for today') });
    const firstIn = formatClock(text(day.firstIn), fmt.locale, timezone);
    const lastOut = formatClock(text(day.lastOut), fmt.locale, timezone);
    const attendance = day.state === 'out' && lastOut ? fmt.t('day_out_at', 'Punched out at {time}', { time: lastOut })
        : firstIn ? fmt.t('day_in_at', 'Punched in at {time}', { time: firstIn }) : fmt.t('day_not_started', 'Not punched in yet');
    rows.push({ key: 'attendance', label: fmt.t('day_attendance', 'Attendance'), detail: attendance });
    const worked = num(day.workedMinutes);
    if (worked !== null) {
        const hours = formatNumber(Math.floor(worked / 60), fmt.locale);
        const minutes = new Intl.NumberFormat(fmt.locale, { minimumIntegerDigits: 2 }).format(worked % 60);
        rows.push({ key: 'worked', label: fmt.t('day_worked', 'Time worked today'), status: fmt.t('day_worked_value', '{hours}h {minutes}m', { hours, minutes }) });
    }
    const upcoming = list(input.follow).map(rec)
        .filter((item) => OPEN_LEAVE.has(String(item.status ?? '').toLowerCase()) && (text(item.ends_on) ?? text(item.starts_on) ?? '') >= fmt.today)
        .sort((a, b) => String(a.starts_on ?? '').localeCompare(String(b.starts_on ?? '')))[0];
    if (upcoming) {
        const from = formatDate(text(upcoming.starts_on), fmt.locale) ?? '';
        const to = formatDate(text(upcoming.ends_on) ?? text(upcoming.starts_on), fmt.locale) ?? from;
        rows.push({ key: 'leave', label: fmt.t('day_next_leave', 'Next leave'), detail: fmt.t('day_next_leave_detail', '{type} · {start} to {end}', { type: text(upcoming.leave_type) ?? '', start: from, end: to }), status: statusLabel(upcoming.status, fmt.t) ?? undefined });
    } else {
        rows.push({ key: 'leave', label: fmt.t('day_next_leave', 'Next leave'), detail: fmt.t('day_no_leave', 'No upcoming leave') });
    }
    return { kind: 'list', rows };
}

/* --------------------------------------------------------------------------------------- recognition & admin */

export function toRecognition(payload: unknown, fmt: Formatter): WidgetView {
    const rows = list(payload).map(rec).map((item, index): ListRow => {
        const recipient = text(rec(item.recipient).name) ?? fmt.t('recognition_unnamed', 'A colleague');
        const nominator = text(rec(item.nominator).name);
        const message = text(item.message);
        const from = nominator ? fmt.t('recognition_from', 'From {name}', { name: nominator }) : null;
        return { key: text(item.id) ?? `recognition-${index}`, label: recipient, detail: [message, from].filter(Boolean).join(' · ') || undefined, status: formatDate(text(item.createdAt), fmt.locale) ?? undefined };
    });
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('recognition_empty', 'No recognition has been shared yet.'));
}

export function toRoles(payload: unknown, fmt: Formatter): WidgetView {
    const rows = list(rec(payload).items).map(rec).filter((role) => text(role.name))
        .sort((a, b) => Number(!!b.privileged) - Number(!!a.privileged) || (num(b.memberCount) ?? 0) - (num(a.memberCount) ?? 0))
        .map((role, index): ListRow => ({
            key: text(role.id) ?? `role-${index}`,
            label: text(role.name) ?? '',
            detail: fmt.t('access_members', 'Members: {count}', { count: formatNumber(num(role.memberCount) ?? 0, fmt.locale) }),
            count: num(role.memberCount) ?? 0,
            status: role.privileged || role.superAdmin ? fmt.t('access_privileged', 'Privileged') : statusLabel(role.status, fmt.t) ?? undefined,
        }));
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('access_empty', 'No roles are defined.'));
}

export function toConnections(payload: unknown, fmt: Formatter): WidgetView {
    const rows = list(payload).map(rec).map((connection, index): ListRow => {
        const catalog = rec(connection.catalog);
        const environment = text(connection.environment);
        return {
            key: text(connection.id) ?? `connection-${index}`,
            label: text(catalog.name) ?? text(catalog.code) ?? fmt.t('connector_unnamed', 'Unnamed connector'),
            detail: [environment ? fmt.t('connector_environment', 'Environment: {environment}', { environment }) : null, connection.verifiedRoundTrip === true ? fmt.t('connector_verified', 'Round trip verified') : null].filter(Boolean).join(' · ') || undefined,
            status: statusLabel(connection.status, fmt.t) ?? undefined,
        };
    });
    return rows.length ? { kind: 'list', rows } : empty('none', fmt.t('connector_empty', 'No integrations are connected.'));
}

/** No API records launch milestones, so the widget says so instead of listing invented steps. */
export function toPlatformChecklist(fmt: Formatter): WidgetView {
    return empty('unavailable', fmt.t('checklist_unavailable', 'Launch readiness tracking is not available in this workspace.'));
}

export type KpiTile = { key: string; label: string; value: string | null; unavailable: string };

/** Summary tiles from the roles and connections payloads the widgets already read; a missing payload is null, never 0. */
export function toGovernanceKpis(roles: unknown, connections: unknown, fmt: Formatter): KpiTile[] {
    const unavailable = fmt.t('kpi_unavailable', 'Not available');
    const roleItems = Array.isArray(rec(roles).items) ? list(rec(roles).items).map(rec) : null;
    const connectionItems = Array.isArray(connections) ? list(connections).map(rec) : null;
    const count = (value: number | null) => (value === null ? null : formatNumber(value, fmt.locale));
    return [
        { key: 'roles', label: fmt.t('kpi_roles', 'Roles'), value: count(roleItems ? roleItems.length : null), unavailable },
        { key: 'members', label: fmt.t('kpi_members', 'Members'), value: count(roleItems ? roleItems.reduce((sum, role) => sum + (num(role.memberCount) ?? 0), 0) : null), unavailable },
        { key: 'integrations', label: fmt.t('kpi_integrations', 'Active integrations'), value: count(connectionItems ? connectionItems.filter((item) => text(item.status)?.toLowerCase() === 'active').length : null), unavailable },
    ];
}

/* ---------------------------------------------------------------------------------------------------- registry */

export const HOME_PATH = '/api/v1/home';

const fromHome = (transform: (payload: unknown, fmt: Formatter) => WidgetView): WidgetSource => ({ primary: HOME_PATH, transform: ({ primary }, fmt) => transform(primary, fmt) });

/** Module-level so each source keeps a stable identity across renders (the data hook depends on it). */
const SOURCES: Readonly<Record<string, WidgetSource>> = {
    'hr-priorities': fromHome(toHrPriorities),
    'hr-approvals': fromHome(toHrApprovals),
    'hr-pipeline': fromHome(toHiringPipeline),
    'hr-payroll': fromHome(toPayrollStatus),
    learning: { primary: '/api/v1/learning-progress', transform: ({ primary }, fmt) => toCourseCompletion(primary, fmt) },
    'my-learning': { primary: '/api/v1/my-learning?pageSize=25', transform: ({ primary }, fmt) => toMyLearning(primary, fmt) },
    'my-leave': {
        primary: '/api/v1/leave/context',
        follow: (context) => { const employeeId = linkedEmployeeId(context); return employeeId ? `/api/v1/leave/balance-cards?employeeId=${encodeURIComponent(employeeId)}` : null; },
        transform: toMyLeave,
    },
    'my-day': {
        primary: '/api/v1/attendance/punches/me',
        follow: (day) => { const employeeId = text(rec(day).employeeId); return employeeId ? `/api/v1/leave-requests?employeeId=${encodeURIComponent(employeeId)}&pageSize=50` : null; },
        transform: toMyDay,
    },
    recognition: { primary: '/api/v1/recognition-events?pageSize=10', transform: ({ primary }, fmt) => toRecognition(primary, fmt) },
    access: { primary: '/api/v1/roles', transform: ({ primary }, fmt) => toRoles(primary, fmt) },
    connectors: { primary: '/api/v1/integrations/connections', transform: ({ primary }, fmt) => toConnections(primary, fmt) },
    'platform-checklist': { primary: null, transform: (_input, fmt) => toPlatformChecklist(fmt) },
};

/** The data source for a widget id, or null for navigation-only (links) widgets. */
export function widgetSource(id: string): WidgetSource | null {
    return Object.hasOwn(SOURCES, id) ? SOURCES[id] : null;
}

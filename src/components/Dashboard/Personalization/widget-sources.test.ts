import { describe, expect, it } from 'vitest';
import {
    formatMinor, statusLabel, toConnections, toCourseCompletion, toHiringPipeline, toHrApprovals, toHrPriorities,
    toMyDay, toMyLearning, toMyLeave, toPayrollStatus, toPlatformChecklist, toRecognition, toRoles, widgetSource,
    type BarRow, type Formatter, type ListRow, type MetricRow, type WidgetView,
} from './widget-sources';
import { createWidgetLoader } from './use-widget-data';

// Translator stub: renders the fallback with params, so assertions read like the English copy.
const fmt: Formatter = {
    locale: 'en-GB',
    today: '2026-11-24',
    t: (_key, fallback, params) => fallback.replace(/\{(\w+)\}/g, (match, name: string) => (params && name in params ? String(params[name]) : match)),
    stageLabel: (stage) => `Stage ${stage}`,
};

const fail = (view: WidgetView, kind: string): never => { throw new Error(`expected ${kind}, got ${view.kind}`); };
const rows = (view: WidgetView): ListRow[] => (view.kind === 'list' ? view.rows : fail(view, 'list'));
const bars = (view: WidgetView): BarRow[] => (view.kind === 'bars' ? view.rows : fail(view, 'bars'));
const metrics = (view: WidgetView): MetricRow[] => (view.kind === 'metrics' ? view.rows : fail(view, 'metrics'));

describe('home-fed HR widgets', () => {
    const home = {
        summary: { headcount: 40, openPositions: 3, pendingLeave: 2, applications: 9, unreadNotifications: 0 },
        compliance: { total: 5, requiringAttention: 1 },
        attention: [
            { id: 'a', domain: 'leave', subject: 'Asha Rao', days: 2, date: '2026-12-01', status: 'pending_approval' },
            { id: 'b', domain: 'payroll', subject: 'R1', status: 'open' },
        ],
        hiringStages: { applied: 6, screening: 3, rejected: 0 },
        latestPayroll: { period: '2026-10', status: 'finalized', employee_count: 38, gross_minor: 1234500, net_minor: 1000000, currency: 'INR', finalized_at: null },
        unavailableSources: [],
    };

    it('priorities show real counts and mark unreadable sources as not available instead of zero', () => {
        const ready = rows(toHrPriorities(home, fmt));
        expect(ready.find((row) => row.key === 'pending-leave')?.status).toBe('2');
        expect(ready.find((row) => row.key === 'notifications')?.status).toBe('0');
        const partial = rows(toHrPriorities({ ...home, unavailableSources: [{ name: 'leave' }, { name: 'compliance' }] }, fmt));
        expect(partial.find((row) => row.key === 'pending-leave')?.status).toBe('Not available');
        expect(partial.find((row) => row.key === 'compliance')?.status).toBe('Not available');
    });

    it('approvals list only leave items with localized dates', () => {
        const view = rows(toHrApprovals(home, fmt));
        expect(view).toHaveLength(1);
        expect(view[0]).toMatchObject({ label: 'Asha Rao', status: 'Pending approval' });
        expect(view[0].detail).toContain('1 Dec 2026');
        expect(toHrApprovals({ ...home, attention: [] }, fmt)).toMatchObject({ kind: 'empty', reason: 'none' });
        expect(toHrApprovals({ ...home, unavailableSources: [{ name: 'leave' }] }, fmt)).toMatchObject({ kind: 'empty', reason: 'unavailable' });
    });

    it('a feed that failed to load is a load error, never "not available for your role"', () => {
        const failed = { ...home, unavailableSources: [{ name: 'leave', reason: 'error' }, { name: 'payroll', reason: 'error' }, { name: 'applications', reason: 'forbidden' }] };
        expect(toHrApprovals(failed, fmt)).toMatchObject({ kind: 'empty', reason: 'none', message: 'This card could not be loaded.' });
        expect(toPayrollStatus(failed, fmt)).toMatchObject({ kind: 'empty', reason: 'none', message: 'This card could not be loaded.' });
        expect(toHiringPipeline(failed, fmt)).toMatchObject({ kind: 'empty', reason: 'unavailable' });
    });

    it('pipeline bars come from recorded stages, largest first, zero stages dropped', () => {
        const view = bars(toHiringPipeline(home, fmt));
        expect(view.map((row) => row.label)).toEqual(['Stage applied', 'Stage screening']);
        expect(view[0]).toMatchObject({ value: 6, total: 9, caption: '6 of 9' });
        expect(toHiringPipeline({ ...home, hiringStages: {} }, fmt)).toMatchObject({ kind: 'empty', reason: 'none' });
    });

    it('payroll status formats minor units with the currency precision and omits missing fields', () => {
        const view = rows(toPayrollStatus(home, fmt));
        expect(view.map((row) => row.key)).toEqual(['period', 'status', 'employees', 'gross', 'net']);
        expect(view.find((row) => row.key === 'period')?.status).toBe('October 2026');
        expect(view.find((row) => row.key === 'net')?.status).toBe(formatMinor(1000000, 'INR', 'en-GB'));
        expect(toPayrollStatus({ ...home, latestPayroll: null }, fmt)).toMatchObject({ kind: 'empty', reason: 'none' });
    });
});

describe('formatting helpers', () => {
    it('uses currency fraction digits instead of a fixed divisor', () => {
        expect(formatMinor(1500, 'JPY', 'en-US')).toBe('¥1,500');
        expect(formatMinor(1500, 'USD', 'en-US')).toBe('$15.00');
        expect(formatMinor(1, 'NOT-A-CURRENCY', 'en-US')).toBeNull();
    });
    it('falls back to the recorded status, readably spaced', () => {
        expect(statusLabel('pending_approval', (_k, fallback) => fallback)).toBe('Pending approval');
        expect(statusLabel('', (_k, fallback) => fallback)).toBeNull();
    });
});

describe('learning widgets', () => {
    it('course completion skips courses without enrollments', () => {
        const view = bars(toCourseCompletion({ courses: [
            { id: '1', title: 'Safety', cohort: { enrolled: 4, completed: 1 } },
            { id: '2', title: 'Unused', cohort: { enrolled: 0, completed: 0 } },
        ] }, fmt));
        expect(view).toEqual([{ key: '1', label: 'Safety', value: 1, total: 4, caption: '1 of 4 completed' }]);
    });
    it('my learning lists states and due dates, never an invented percentage', () => {
        const view = toMyLearning({ items: [{ id: 'e1', courseTitle: 'Ethics', state: 'assigned', due: { dueDate: '2026-12-10' }, progress: { percentComplete: null } }] }, fmt);
        expect(view.kind).toBe('list');
        expect(rows(view)[0]).toMatchObject({ label: 'Ethics', status: 'Assigned', detail: 'Due 10 Dec 2026' });
        expect(toMyLearning({ items: [] }, fmt)).toMatchObject({ kind: 'empty', reason: 'none' });
    });
});

describe('employee widgets', () => {
    it('my leave needs a linked employee and shows available balances', () => {
        expect(toMyLeave({ primary: { employee: null }, follow: null }, fmt)).toMatchObject({ kind: 'empty', reason: 'unlinked' });
        const view = metrics(toMyLeave({ primary: { employee: { id: 'e1' } }, follow: [{ leaveType: 'EL', leaveTypeName: 'Earned leave', available: 7.5 }, { leaveType: 'X' }] }, fmt));
        expect(view).toEqual([{ key: 'EL', label: 'Earned leave', value: '7.5', unit: 'days' }]);
    });
    it('my day combines the punch day with the next open leave request', () => {
        const day = { employeeId: 'e1', timezone: 'UTC', state: 'in', firstIn: '2026-11-24T09:05:00Z', lastOut: null, workedMinutes: 125, shift: { name: 'General', startsAt: '09:00:00', endsAt: '18:00:00' } };
        const leave = [
            { starts_on: '2026-11-01', ends_on: '2026-11-02', status: 'approved', leave_type: 'EL' },
            { starts_on: '2026-12-20', ends_on: '2026-12-21', status: 'rejected', leave_type: 'CL' },
            { starts_on: '2026-12-05', ends_on: '2026-12-06', status: 'approved', leave_type: 'EL' },
        ];
        const view = rows(toMyDay({ primary: day, follow: leave }, fmt));
        expect(view.find((row) => row.key === 'shift')).toMatchObject({ detail: 'General', status: '09:00–18:00' });
        expect(view.find((row) => row.key === 'attendance')?.detail).toBe('Punched in at 09:05');
        expect(view.find((row) => row.key === 'worked')?.status).toBe('2h 05m');
        expect(view.find((row) => row.key === 'leave')?.detail).toBe('EL · 5 Dec 2026 to 6 Dec 2026');
        expect(toMyDay({ primary: {}, follow: null }, fmt)).toMatchObject({ kind: 'empty', reason: 'unlinked' });
    });
    it('recognition shows recipient, message and nominator', () => {
        const view = rows(toRecognition([{ id: 'r1', recipient: { name: 'Ravi' }, nominator: { name: 'Meera' }, message: 'Great release', createdAt: '2026-11-20T10:00:00Z' }], fmt));
        expect(view[0]).toMatchObject({ label: 'Ravi', detail: 'Great release · From Meera' });
        expect(toRecognition([], fmt)).toMatchObject({ kind: 'empty', reason: 'none' });
    });
});

describe('admin widgets', () => {
    it('roles put privileged roles first with member counts', () => {
        const view = rows(toRoles({ items: [{ id: '1', name: 'Employee', memberCount: 30, status: 'active' }, { id: '2', name: 'Owner', memberCount: 1, privileged: true }] }, fmt));
        expect(view.map((row) => row.label)).toEqual(['Owner', 'Employee']);
        expect(view[0]).toMatchObject({ status: 'Privileged', detail: 'Members: 1' });
    });
    it('connections use the catalog name and never invent a status', () => {
        const view = rows(toConnections([{ id: 'c', catalog: { code: 'tally' }, environment: 'sandbox', status: null, verifiedRoundTrip: true }], fmt));
        expect(view[0]).toEqual({ key: 'c', label: 'tally', detail: 'Environment: sandbox · Round trip verified', status: undefined });
    });
    it('launch checklist has no source and says so', () => {
        expect(toPlatformChecklist(fmt)).toMatchObject({ kind: 'empty', reason: 'unavailable' });
    });
});

describe('registry and loader', () => {
    it('maps every data widget to an existing route and links widgets to none', () => {
        for (const id of ['hr-priorities', 'hr-approvals', 'hr-pipeline', 'hr-payroll']) expect(widgetSource(id)?.primary).toBe('/api/v1/home');
        expect(widgetSource('my-leave')?.follow?.({ employee: { id: 'e 1' } })).toBe('/api/v1/leave/balance-cards?employeeId=e%201');
        expect(widgetSource('my-leave')?.follow?.({ employee: null })).toBeNull();
        expect(widgetSource('governance')).toBeNull();
        expect(widgetSource('toString')).toBeNull();
    });

    it('shares one request per path, maps 403 to forbidden and retries failures', async () => {
        const calls: string[] = [];
        let status = 403;
        const fetcher = (async (input: RequestInfo | URL) => {
            calls.push(String(input));
            return new Response(JSON.stringify(status === 200 ? { data: { ok: 1 } } : { error: {} }), { status });
        }) as typeof fetch;
        const loader = createWidgetLoader('user-a|EMPLOYEE|home', fetcher);
        const [a, b] = await Promise.all([loader.read('/api/v1/home'), loader.read('/api/v1/home')]);
        expect(calls).toHaveLength(1);
        expect(a).toEqual({ ok: false, data: null, forbidden: true });
        expect(b).toEqual(a);
        status = 200;
        await expect(loader.read('/api/v1/home')).resolves.toEqual({ ok: true, data: { ok: 1 }, forbidden: false });
        await loader.read('/api/v1/home');
        expect(calls).toHaveLength(2);
    });
});

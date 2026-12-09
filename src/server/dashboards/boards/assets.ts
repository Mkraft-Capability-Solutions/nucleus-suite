import "server-only";

import { ASSET_PROJECTION, HOLDER_LATERAL } from "@/server/assets/service";
import { barPanel, dayLabel, humanise, listPanel, num, partsPanel, plural, tablePanel, withSource } from "../compose";
import { plain, runAll, type Row, type Scope } from "../query";
import type { Kpi, Panel } from "../types";

type Built = { kpis: Kpi[]; panels: Panel[]; insights: string[]; employeesInScope: number | null };

const rowsOf = (rows: Row[] | null) => rows ?? [];
const first = (rows: Row[] | null): Row => rows?.[0] ?? {};

/** Days ahead a return counts as "due soon" on the board. */
const DUE_SOON_DAYS = 14;
const DATE_TEXT = "'^\\d{4}-\\d{2}-\\d{2}$'";

/**
 * The register as one row per asset with its derived state (the same derivation as the Asset register screen),
 * plus `due_on`, the expected return as a date when the stored text is one. $1 tenant · $2 timezone.
 */
const ASSETS = `assets as (
  select a.*, case when a.expected_return ~ ${DATE_TEXT} then a.expected_return::date end as due_on
  from (select ${ASSET_PROJECTION} from asset_catalog ac ${HOLDER_LATERAL}
         where ac.tenant_id = $1::uuid and ac.attributes->>'type' is not null) a)`;

/* ================================================================== */
/* S11 · Asset operations                                              */
/* ================================================================== */

export async function assetBoard(scope: Scope): Promise<Built> {
  const data = await runAll(scope.access, {
    position: plain(scope, `
      with ${ASSETS}
      select count(*)::int as total,
        count(*) filter (where status = 'available')::int as available,
        count(*) filter (where status = 'allocated')::int as allocated,
        count(*) filter (where status = 'returned')::int as returned,
        count(*) filter (where status = 'written_off')::int as written_off,
        count(*) filter (where status = 'allocated' and due_on < (select d from today))::int as overdue,
        count(*) filter (where status = 'allocated' and due_on >= (select d from today) and due_on <= (select d from today) + ${DUE_SOON_DAYS})::int as due_soon,
        count(*) filter (where status = 'allocated' and not acknowledged_by_employee)::int as unacknowledged,
        count(*) filter (where status = 'allocated' and clearance_item)::int as clearance_held
      from assets`),
    byType: plain(scope, `
      with ${ASSETS}
      select asset_type as name,
        count(*) filter (where status = 'allocated')::int as allocated,
        count(*) filter (where status = 'available')::int as available,
        count(*) filter (where status in ('returned', 'written_off'))::int as other
      from assets group by 1 order by count(*) desc, 1 limit 12`),
    returns: plain(scope, `
      with ${ASSETS}
      select asset_code, asset_type, holder_name, due_on, (due_on < (select d from today)) as overdue
      from assets where status = 'allocated' and due_on is not null
      order by due_on asc, asset_code asc limit 10`),
    clearance: plain(scope, `
      with ${ASSETS}
      select asset_code, asset_type, holder_name, issued_on
      from assets where status = 'allocated' and clearance_item
      order by asset_code asc limit 10`),
    recent: plain(scope, `
      with ${ASSETS}
      select asset_code, asset_type, holder_name, issued_on
      from assets where status = 'allocated' and issued_on ~ ${DATE_TEXT}
      order by issued_on desc, asset_code asc limit 10`),
  });

  const position = first(data.position);
  const total = num(position.total);
  const overdue = num(position.overdue);
  const unacknowledged = num(position.unacknowledged);
  const known = data.position !== null;
  const empty = known && total === 0;
  const kpi = (id: string, label: string, value: number, hint: string, extra: Partial<Kpi> = {}): Kpi =>
    ({ id, label, value: known && !empty ? value : null, format: "count", hint: empty ? "No assets are catalogued yet" : hint, ...extra });

  const kpis: Kpi[] = [
    { ...kpi("total", "Assets in register", total, "All catalogued assets", { target: "assets" }), value: known ? total : null },
    kpi("allocated", "In custody", num(position.allocated), "Issued to employees"),
    kpi("available", "Available", num(position.available), "Ready to issue"),
    kpi("overdue", "Returns overdue", overdue, "Past the expected return date", { tone: overdue ? "risk" : "neutral" }),
    kpi("due-soon", "Returns due soon", num(position.due_soon), `Within ${DUE_SOON_DAYS} days`, { tone: num(position.due_soon) ? "attention" : "neutral" }),
    kpi("clearance", "Clearance items held", num(position.clearance_held), "Held by employees, needed at exit", { tone: num(position.clearance_held) ? "attention" : "neutral" }),
  ];

  const types = rowsOf(data.byType);
  const stateParts = [
    { name: "In custody", value: num(position.allocated) },
    { name: "Available", value: num(position.available) },
    { name: "Returned", value: num(position.returned) },
    { name: "Written off", value: num(position.written_off) },
  ];
  const holderOrDash = (row: Row) => (row.holder_name ? String(row.holder_name) : "Not assigned");
  const panels: Panel[] = [
    withSource(data.position, partsPanel(
      { id: "state", title: "Register position", subtitle: "Assets by state", span: 4, format: "count", emptyMessage: "No assets are catalogued yet.", target: "assets" },
      stateParts,
    )),
    withSource(data.byType, barPanel(
      { id: "types", title: "Assets by type", subtitle: "Custody against stock", span: 8, format: "count", emptyMessage: "No assets are catalogued yet.", target: "assets" },
      types.map((row) => humanise(String(row.name))).reverse(),
      [
        { name: "In custody", data: types.map((row) => num(row.allocated)).reverse(), stack: "state" },
        { name: "Available", data: types.map((row) => num(row.available)).reverse(), stack: "state" },
        { name: "Returned or written off", data: types.map((row) => num(row.other)).reverse(), stack: "state" },
      ],
      true,
    )),
    withSource(data.returns, tablePanel(
      { id: "returns", title: "Expected returns", subtitle: "Earliest first", span: 6, emptyMessage: "No issued asset has an expected return date.", target: "assets" },
      [{ key: "asset", label: "Asset" }, { key: "holder", label: "Held by" }, { key: "due", label: "Due" }, { key: "state", label: "Status" }],
      rowsOf(data.returns).map((row) => ({
        asset: `${String(row.asset_code)} · ${humanise(String(row.asset_type))}`,
        holder: holderOrDash(row),
        due: dayLabel(String(row.due_on).slice(0, 10)),
        state: row.overdue ? "Overdue" : "On time",
      })),
    )),
    withSource(data.clearance, listPanel(
      { id: "clearance", title: "Clearance items in custody", subtitle: "Must be returned before exit clearance", span: 6, emptyMessage: "No clearance item is currently issued.", target: "assets" },
      rowsOf(data.clearance).map((row) => ({
        label: `${String(row.asset_code)} · ${humanise(String(row.asset_type))}`,
        detail: `${holderOrDash(row)}${row.issued_on ? ` · issued ${dayLabel(String(row.issued_on).slice(0, 10))}` : ""}`,
        status: "Held",
        tone: "attention" as const,
      })),
    )),
    withSource(data.recent, tablePanel(
      { id: "recent", title: "Latest issues", subtitle: "Most recent custody", span: 12, emptyMessage: "No issue dates are recorded.", target: "assets" },
      [{ key: "asset", label: "Asset" }, { key: "holder", label: "Issued to" }, { key: "issued", label: "Issued on" }],
      rowsOf(data.recent).map((row) => ({ asset: `${String(row.asset_code)} · ${humanise(String(row.asset_type))}`, holder: holderOrDash(row), issued: dayLabel(String(row.issued_on).slice(0, 10)) })),
    )),
  ];

  const insights: string[] = [];
  if (known && !empty) {
    insights.push(`${plural(num(position.allocated), "asset is", "assets are")} in custody and ${num(position.available)} ${num(position.available) === 1 ? "is" : "are"} available.`);
    if (overdue) insights.push(`${plural(overdue, "return is", "returns are")} past the expected date.`);
    if (unacknowledged) insights.push(`${plural(unacknowledged, "issued asset has", "issued assets have")} not been acknowledged by the employee.`);
    if (num(position.clearance_held)) insights.push(`${plural(num(position.clearance_held), "clearance item is", "clearance items are")} still with employees.`);
  }
  return { kpis, panels, insights, employeesInScope: null };
}

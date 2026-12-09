import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { departmentNameSql, locationNameSql } from "@/server/organization/org-labels";
import { resolveScreen } from "@/server/ai/nucleus/app-knowledge";
import { COMPLIANCE_LINK, PEOPLE_LINK, reachOf, type DeepLink, type PeopleScope } from "@/server/ai/nucleus/people-tools";
import type { ChatColumn, ChatTable } from "@/server/ai/nucleus/ledger-tools";
import { tenantTx, type Access } from "@/server/platform/access";
import { missingText } from "@/lib/display/missing";

/**
 * Global-mobility read tools for the Nucleus Volt Assistant: international workers, visas and passports.
 *
 * Same guarantees as the other people tools (people-tools.ts):
 *  - Reach: employee.read sees the (company-scoped) directory; without it only the caller's own linked record
 *    (reachOf throws 403 when there is neither).
 *  - Tenant: every statement runs through tenantTx with an explicit `e.tenant_id = $1` filter; the optional company
 *    filter is a company the route already validated against the tenant (resolveActiveCompany).
 *  - No identifiers: visa numbers, work-permit numbers and passport numbers are never selected, so they cannot leak
 *    into a reply, a transcript or a run step. Only types, countries and dates are returned.
 *  - Columns from migration 0037 and employees.metadata are discovered through information_schema, so a database
 *    without them answers "not recorded" instead of failing.
 *
 * Results are chat tables (same shape as ledger-tools) with locale keys for the title and columns.
 */

export const MOBILITY_TOOLS = ["expatriate_summary", "visa_list", "passport_holders"] as const;
export type MobilityTool = (typeof MOBILITY_TOOLS)[number];
export const isMobilityTool = (name: string): name is MobilityTool => (MOBILITY_TOOLS as readonly string[]).includes(name);

/** Columns each tool needs; the tool reports "not recorded" when one is missing. */
export const EXPATRIATE_COLUMNS = ["is_expatriate", "home_country", "host_country", "visa_type"] as const;
export const VISA_COLUMNS = ["visa_type", "visa_issuing_country", "visa_issue_date", "visa_expiry_date", "host_country"] as const;
export const PASSPORT_COLUMNS = ["metadata"] as const;

const ROW_LIMIT = 50;
const DEFAULT_ROWS = 25;
const INACTIVE = "('separated', 'exited', 'relieved', 'archived', 'terminated')";
const ISO_COUNTRY = /^[A-Za-z]{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const limitArg = z.coerce.number().int().min(1).max(ROW_LIMIT).optional();
const entityArg = z.string().trim().min(1).max(120).optional();
const summaryArgs = z.object({ legalEntity: entityArg, hostCountry: z.string().trim().regex(ISO_COUNTRY).optional() });
const visaArgs = z.object({ expiringWithinDays: z.coerce.number().int().min(1).max(730).optional(), country: z.string().trim().regex(ISO_COUNTRY).optional(), legalEntity: entityArg, limit: limitArg });
const passportArgs = z.object({ validBeyond: z.string().trim().regex(ISO_DATE).optional(), legalEntity: entityArg, limit: limitArg });

/** The table plus the summary figures the model quotes. */
export type MobilityResult =
  | { available: false; message: string; actions: DeepLink[] }
  | { available: true; total: number; table: ChatTable; breakdown?: Record<string, unknown>; note?: string; actions: DeepLink[] };

const col = (key: string, labelKey: string, label: string, kind?: ChatColumn["kind"]): ChatColumn => ({ key, label, labelKey, ...(kind ? { kind } : {}) });

function link(screenId: string, fallback: DeepLink): DeepLink {
  const target = resolveScreen(screenId);
  return target ? { label: target.label, tab: target.tab, domain: target.domain, sub: target.sub } : fallback;
}

async function employeeColumns(access: Access): Promise<Set<string>> {
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select column_name from information_schema.columns where table_schema = current_schema() and table_name = 'employees'`,
      [],
    ),
  ]);
  return new Set((rows as Array<{ column_name: string }>).map((row) => row.column_name));
}

/**
 * Shared WHERE clause: tenant ($1), reach ($2 = own employee id or null), validated company ($3), legal entity by id
 * or name ($4), active employees only. Placeholders after $4 belong to the caller.
 */
function baseFilter(hasCompany: boolean): string {
  return `e.tenant_id = $1
      and ($2::uuid is null or e.id = $2::uuid)
      and ($3::uuid is null ${hasCompany ? "or e.legal_entity_id = $3::uuid" : ""})
      and ($4::text is null ${hasCompany ? "or le.id::text = $4 or le.legal_name ilike '%' || $4 || '%'" : ""})
      and coalesce(lower(e.status), 'active') not in ${INACTIVE}`;
}

function baseValues(access: Access, scope: PeopleScope, legalEntity: string | undefined): unknown[] {
  const reach = reachOf(access);
  const entity = legalEntity ? (UUID.test(legalEntity) ? legalEntity : legalEntity.replace(/[%_\\]/g, "")) : null;
  return [access.tenantId, reach.kind === "self" ? reach.employeeId : null, scope.companyId ?? null, entity];
}

const entityJoin = (hasCompany: boolean) => (hasCompany ? "left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id" : "");
const entityName = (hasCompany: boolean) => (hasCompany ? "le.legal_name" : "null::text");
const personName = "trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) || ' (' || e.employee_code || ')'";

function missing(columns: ReadonlySet<string>, needed: readonly string[]): boolean {
  return needed.some((column) => !columns.has(column));
}

/* -------------------------------------------------------------------------- */
/* expatriate_summary                                                          */
/* -------------------------------------------------------------------------- */

/**
 * International workers: flagged expatriate, or working in a host country other than their home country, or holding
 * a visa. Grouped by home country, host country, legal entity and visa type.
 */
export async function expatriateSummary(access: Access, raw: unknown, scope: PeopleScope = {}): Promise<MobilityResult> {
  const input = summaryArgs.parse(raw ?? {});
  const values = baseValues(access, scope, input.legalEntity);
  const columns = await employeeColumns(access);
  const actions = [link("core_people", PEOPLE_LINK), link("core_compliance", COMPLIANCE_LINK)];
  if (missing(columns, EXPATRIATE_COLUMNS)) {
    return { available: false, message: "The platform does not record expatriate or international-assignment details yet.", actions };
  }
  const hasCompany = columns.has("legal_entity_id");
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select trim(e.home_country) as home_country, trim(e.host_country) as host_country, ${entityName(hasCompany)} as legal_entity,
              e.visa_type, count(*)::int as people
         from employees e
         ${entityJoin(hasCompany)}
        where ${baseFilter(hasCompany)}
          and ($5::text is null or upper(trim(e.host_country)) = $5)
          and (e.is_expatriate
               or (e.host_country is not null and e.home_country is not null and e.host_country <> e.home_country)
               or e.visa_type is not null)
        group by 1, 2, 3, 4
        order by people desc, 1, 2
        limit 200`,
      [...values, input.hostCountry?.toUpperCase() ?? null],
    ),
  ]);
  const groups = rows as Array<{ home_country: string | null; host_country: string | null; legal_entity: string | null; visa_type: string | null; people: number }>;
  const total = groups.reduce((sum, group) => sum + Number(group.people), 0);
  const tally = (pick: (group: (typeof groups)[number]) => string | null) =>
    groups.reduce<Record<string, number>>((acc, group) => {
      const key = pick(group) ?? missingText();
      acc[key] = (acc[key] ?? 0) + Number(group.people);
      return acc;
    }, {});
  return {
    available: true,
    total,
    breakdown: { byHostCountry: tally((g) => g.host_country), byHomeCountry: tally((g) => g.home_country), byLegalEntity: tally((g) => g.legal_entity), byVisaType: tally((g) => g.visa_type) },
    table: {
      title: "International workforce",
      titleKey: "volt_table_expatriates",
      columns: [
        col("homeCountry", "volt_col_home_country", "Home country"), col("hostCountry", "volt_col_host_country", "Host country"),
        col("legalEntity", "volt_col_legal_entity", "Legal entity"), col("visaType", "volt_col_visa_type", "Visa type"), col("people", "volt_col_people", "People", "number"),
      ],
      rows: groups.map((g) => ({ homeCountry: g.home_country, hostCountry: g.host_country, legalEntity: g.legal_entity, visaType: g.visa_type, people: Number(g.people) })),
      total: groups.length,
      shown: groups.length,
      origin: "employees.is_expatriate, home_country, host_country, visa_type",
    },
    actions,
  };
}

/* -------------------------------------------------------------------------- */
/* visa_list                                                                   */
/* -------------------------------------------------------------------------- */

export async function visaList(access: Access, raw: unknown, scope: PeopleScope = {}): Promise<MobilityResult> {
  const input = visaArgs.parse(raw ?? {});
  const values = baseValues(access, scope, input.legalEntity);
  const columns = await employeeColumns(access);
  const actions = [link("core_compliance", COMPLIANCE_LINK), link("core_people", PEOPLE_LINK)];
  if (missing(columns, VISA_COLUMNS)) {
    return { available: false, message: "The platform does not record visa details yet.", actions };
  }
  const hasCompany = columns.has("legal_entity_id");
  const limit = input.limit ?? DEFAULT_ROWS;
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select ${personName} as employee, ${entityName(hasCompany)} as legal_entity, e.visa_type,
              trim(e.visa_issuing_country) as issuing_country, trim(e.host_country) as host_country,
              e.visa_issue_date::text as issued_on, e.visa_expiry_date::text as expires_on,
              case when e.visa_expiry_date is null then null else (e.visa_expiry_date - current_date)::int end as days_left,
              count(*) over ()::int as total
         from employees e
         ${entityJoin(hasCompany)}
        where ${baseFilter(hasCompany)}
          and (e.visa_type is not null or e.visa_expiry_date is not null)
          and ($5::int is null or e.visa_expiry_date between current_date and current_date + $5::int)
          and ($6::text is null or upper(trim(e.visa_issuing_country)) = $6 or upper(trim(e.host_country)) = $6)
        order by e.visa_expiry_date asc nulls last, e.employee_code asc
        limit ${limit}`,
      [...values, input.expiringWithinDays ?? null, input.country?.toUpperCase() ?? null],
    ),
  ]);
  const list = rows as Array<{ employee: string; legal_entity: string | null; visa_type: string | null; issuing_country: string | null; host_country: string | null; issued_on: string | null; expires_on: string | null; days_left: number | null; total: number }>;
  const total = list[0]?.total ?? 0;
  return {
    available: true,
    total,
    table: {
      title: "Employees with visas",
      titleKey: "volt_table_visas",
      columns: [
        col("employee", "volt_col_employee", "Employee"), col("legalEntity", "volt_col_legal_entity", "Legal entity"), col("visaType", "volt_col_visa_type", "Visa type"),
        col("issuingCountry", "volt_col_issuing_country", "Issued by"), col("hostCountry", "volt_col_host_country", "Host country"),
        col("issuedOn", "volt_col_issued_on", "Issued on", "date"), col("expiresOn", "volt_col_expires_on", "Expires on", "date"), col("daysLeft", "volt_col_days_left", "Days left", "number"),
      ],
      rows: list.map((r) => ({ employee: r.employee, legalEntity: r.legal_entity, visaType: r.visa_type, issuingCountry: r.issuing_country, hostCountry: r.host_country, issuedOn: r.issued_on, expiresOn: r.expires_on, daysLeft: r.days_left })),
      total,
      shown: list.length,
      origin: "employees.visa_type, visa_issuing_country, visa_issue_date, visa_expiry_date",
    },
    actions,
  };
}

/* -------------------------------------------------------------------------- */
/* passport_holders                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Employees with a passport on record (employee wizard keys passportToken / passportExpiry in employees.metadata).
 * The passport number itself is never selected; only whether one is on record and its expiry.
 */
export async function passportHolders(access: Access, raw: unknown, scope: PeopleScope = {}): Promise<MobilityResult> {
  const input = passportArgs.parse(raw ?? {});
  const values = baseValues(access, scope, input.legalEntity);
  const columns = await employeeColumns(access);
  const actions = [link("core_people", PEOPLE_LINK)];
  if (missing(columns, PASSPORT_COLUMNS)) {
    return { available: false, message: "The platform does not record passport details yet.", actions };
  }
  const hasCompany = columns.has("legal_entity_id");
  const limit = input.limit ?? DEFAULT_ROWS;
  const expiry = "(case when coalesce(e.metadata->>'passportExpiry', '') ~ '^\\d{4}-\\d{2}-\\d{2}$' then (e.metadata->>'passportExpiry')::date end)";
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select ${personName} as employee, ${entityName(hasCompany)} as legal_entity,
              e.designation, ${departmentNameSql("e")} as department, ${locationNameSql("e")} as location, ${expiry}::text as passport_expiry,
              count(*) over ()::int as total
         from employees e
         ${entityJoin(hasCompany)}
        where ${baseFilter(hasCompany)}
          and (coalesce(trim(e.metadata->>'passportToken'), '') <> '' or ${expiry} is not null)
          and ($5::date is null or ${expiry} >= $5::date)
        order by ${expiry} desc nulls last, e.employee_code asc
        limit ${limit}`,
      [...values, input.validBeyond ?? null],
    ),
  ]);
  const list = rows as Array<{ employee: string; legal_entity: string | null; designation: string | null; department: string | null; location: string | null; passport_expiry: string | null; total: number }>;
  const total = list[0]?.total ?? 0;
  return {
    available: true,
    total,
    note: "Passport numbers are never shown. Willingness to travel is not recorded on the platform; ask the people concerned.",
    table: {
      title: "Employees with a passport on record",
      titleKey: "volt_table_passports",
      columns: [
        col("employee", "volt_col_employee", "Employee"), col("legalEntity", "volt_col_legal_entity", "Legal entity"), col("designation", "volt_col_designation", "Designation"),
        col("department", "volt_col_department", "Department"), col("location", "volt_col_location", "Location"), col("passportExpiry", "volt_col_passport_expiry", "Passport expiry", "date"),
      ],
      rows: list.map((r) => ({ employee: r.employee, legalEntity: r.legal_entity, designation: r.designation, department: r.department, location: r.location, passportExpiry: r.passport_expiry })),
      total,
      shown: list.length,
      origin: "employees.metadata (passportToken, passportExpiry)",
    },
    actions,
  };
}

export async function runMobilityTool(access: Access, tool: MobilityTool, args: unknown, scope: PeopleScope = {}): Promise<MobilityResult> {
  switch (tool) {
    case "expatriate_summary":
      return expatriateSummary(access, args, scope);
    case "visa_list":
      return visaList(access, args, scope);
    case "passport_holders":
      return passportHolders(access, args, scope);
    default: {
      const unreachable: never = tool;
      throw new Error(`Unknown mobility tool ${String(unreachable)}`);
    }
  }
}

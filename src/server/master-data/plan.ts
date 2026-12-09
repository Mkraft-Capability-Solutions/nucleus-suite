import { LOP_PAY_COMPONENT, COMMON_DOCUMENT_TYPES, COMMON_SHIFTS, COMMON_WORKER_CATEGORIES, COUNTRY_PACKS, INTEGRATION_CATALOG } from "./packs";
import type { MasterProfile } from "./profile";

/** Value of `attributes.source` on every row the master-data creator writes. */
export const MASTER_SOURCE = "master_data";

export type Ref = { kind: "row"; table: string; code: string } | { kind: "jurisdiction"; country: string } | { kind: "country"; country: string }
  /** The country's statutory rule pack: the named one if present, else the country's existing pack. */
  | { kind: "pack"; country: string; code: string };

export type PlanRow = {
  scope: "global" | "tenant";
  table: string;
  /** Natural key: unique per table (and tenant for tenant rows). */
  code: string;
  attributes: Record<string, unknown>;
  /** Foreign-key columns resolved at apply time. */
  refs: Record<string, Ref>;
  /** Typed columns for tables that are not generic `attributes` tables. */
  columns?: Record<string, unknown>;
};

export type MasterPlan = { tenantSlug: string; rows: PlanRow[] };

/** Order the tables are written in; parents before children. */
export const MASTER_TABLE_ORDER = [
  "currencies", "countries", "jurisdictions", "statutory_rule_packs", "statutory_forms", "integration_catalog",
  "legal_entities", "establishments", "business_units", "cost_centers", "departments", "locations", "grades",
  "worker_categories", "shifts", "document_types", "leave_types", "pay_components", "holiday_calendars", "holidays", "tenant_settings",
] as const;
export type MasterTable = (typeof MASTER_TABLE_ORDER)[number];

const attrs = (code: string, name: string, extra: Record<string, unknown> = {}) => ({ code, name, title: name, status: "active", source: MASTER_SOURCE, ...extra });

/** Deterministic, pure: the full list of rows the profile implies, in write order. */
export function buildMasterPlan(profile: MasterProfile): MasterPlan {
  // Safe: profile.country / holidayRegion are validated against COUNTRY_PACKS keys by masterProfileSchema.
  const pack = COUNTRY_PACKS[profile.country]!;
  const region = COUNTRY_PACKS[profile.holidayRegion]!;
  const rows: PlanRow[] = [];
  const g = (table: string, code: string, attributes: Record<string, unknown>, refs: Record<string, Ref> = {}, columns?: Record<string, unknown>) =>
    rows.push({ scope: "global", table, code, attributes, refs, columns });
  const t = (table: string, code: string, attributes: Record<string, unknown>, refs: Record<string, Ref> = {}, columns?: Record<string, unknown>) =>
    rows.push({ scope: "tenant", table, code, attributes, refs, columns });

  const currencies = new Set([pack.currency, profile.currency]);
  for (const currency of currencies) {
    const owner = Object.values(COUNTRY_PACKS).find((p) => p.currency === currency);
    g("currencies", currency, {}, {}, { alpha_code: currency, name: owner?.currencyName ?? currency, minor_units: owner?.minorUnits ?? 2 });
  }
  for (const c of new Set([profile.country, profile.holidayRegion])) {
    // Safe: both codes are validated pack keys.
    const p = COUNTRY_PACKS[c]!;
    g("countries", c, {}, {}, { iso_code: c, name: p.countryName, default_currency_code: p.currency, default_timezone: p.timezone });
    g("jurisdictions", c, {}, { country_id: { kind: "country", country: c } }, { code: c, name: p.countryName, kind: "country" });
  }
  g("statutory_rule_packs", profile.statutoryRegime, attrs(profile.statutoryRegime, `${pack.countryName} statutory pack`),
    { country_id: { kind: "country", country: profile.country }, jurisdiction_id: { kind: "jurisdiction", country: profile.country } });
  for (const form of pack.statutoryForms) {
    g("statutory_forms", form.code, attrs(form.code, form.name), { jurisdiction_id: { kind: "jurisdiction", country: profile.country }, statutory_rule_pack_id: { kind: "pack", country: profile.country, code: profile.statutoryRegime } });
  }
  for (const item of INTEGRATION_CATALOG) g("integration_catalog", item.code, attrs(item.code, item.name, { category: item.category }));

  const root = profile.entities[0]!; // Safe: schema requires at least one entity.
  for (const entity of profile.entities) {
    t("legal_entities", entity.code, { source: MASTER_SOURCE, fiscalYearStartMonth: profile.fiscalYearStartMonth },
      { jurisdiction_id: { kind: "jurisdiction", country: profile.country }, ...(entity.code === root.code ? {} : { parent_legal_entity_id: { kind: "row", table: "legal_entities", code: root.code } }) },
      { code: entity.code, legal_name: entity.name, currency_code: profile.currency, entity_kind: entity.kind, root_code: root.code });
    const le = { kind: "row", table: "legal_entities", code: entity.code } as const;
    t("establishments", `EST-${entity.code}`, attrs(`EST-${entity.code}`, `${entity.name} establishment`), { legal_entity_id: le, jurisdiction_id: { kind: "jurisdiction", country: profile.country } });
    t("business_units", `BU-${entity.code}`, attrs(`BU-${entity.code}`, `${entity.name} business unit`), { legal_entity_id: le });
    t("cost_centers", `CC-${entity.code}`, attrs(`CC-${entity.code}`, `${entity.name} cost centre`), { legal_entity_id: le });
  }
  const bu = { kind: "row", table: "business_units", code: `BU-${root.code}` } as const;
  const est = { kind: "row", table: "establishments", code: `EST-${root.code}` } as const;
  for (const d of profile.departments) t("departments", d.code, attrs(d.code, d.name), { business_unit_id: bu });
  for (const l of profile.locations) t("locations", l.code, attrs(l.code, l.name, { city: l.city, state: l.state, country: profile.country }), { establishment_id: est });
  for (const gr of profile.grades) t("grades", gr.code, attrs(gr.code, gr.name, { level: gr.level }));
  for (const w of COMMON_WORKER_CATEGORIES) t("worker_categories", w.code, attrs(w.code, w.name));
  for (const s of COMMON_SHIFTS) t("shifts", s.code, attrs(s.code, s.name));
  for (const d of COMMON_DOCUMENT_TYPES) t("document_types", d.code, attrs(d.code, d.name));
  for (const l of profile.leaveTypes) t("leave_types", l.code, attrs(l.code, l.name, { annual_days: l.annualDays, carry_forward_max: l.carryForward, paid: l.paid }));
  for (const p of profile.payComponents) t("pay_components", p.code, attrs(p.code, p.name, { kind: p.kind, currency: profile.currency }));
  if (!profile.payComponents.some((p) => p.code === LOP_PAY_COMPONENT.code)) {
    t("pay_components", LOP_PAY_COMPONENT.code, attrs(LOP_PAY_COMPONENT.code, LOP_PAY_COMPONENT.name, { kind: LOP_PAY_COMPONENT.kind, currency: profile.currency }));
  }
  const calendar = `HC-${profile.holidayRegion}`;
  t("holiday_calendars", calendar, attrs(calendar, `${region.countryName} holidays`, { region: profile.holidayRegion }), { jurisdiction_id: { kind: "jurisdiction", country: profile.holidayRegion } });
  for (const year of profile.holidayYears) {
    for (const h of region.holidays) {
      const date = `${year}-${h.monthDay}`;
      const hc = `H-${profile.holidayRegion}-${date}`;
      t("holidays", hc, attrs(hc, h.name, { holiday_date: date, type: "national", applicable_locations: "all" }), { holiday_calendar_id: { kind: "row", table: "holiday_calendars", code: calendar } });
    }
  }
  t("tenant_settings", "tenant", {}, {}, {
    locale: profile.defaultLocale, timezone: profile.timezone, currency: profile.currency,
    settings: { source: MASTER_SOURCE, locales: profile.locales, fiscalYearStartMonth: profile.fiscalYearStartMonth, statutoryRegime: profile.statutoryRegime, country: profile.country },
  });
  return { tenantSlug: profile.tenantSlug, rows };
}

/** Planned row count per table, in write order. */
export function planSummary(plan: MasterPlan): Array<{ table: string; rows: number }> {
  const counts = new Map<string, number>();
  for (const row of plan.rows) counts.set(row.table, (counts.get(row.table) ?? 0) + 1);
  return MASTER_TABLE_ORDER.filter((table) => counts.has(table)).map((table) => ({ table, rows: counts.get(table) ?? 0 }));
}

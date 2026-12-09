"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/context/I18nContext";
import { listTenants, newIdempotencyKey } from "../DemoData/client";
import { ErrorBox, StateLine } from "../DemoData/Field";
import type { PlatformTenant } from "../DemoData/types";
import styles from "../DemoData/DemoData.module.css";
import { fetchMasterDefaults, generateMaster, type MasterDefaults, type MasterProfileInput, type MasterResult, previewMaster } from "./client";
import { formatLines, LIST_COLUMNS, type ListKey, parseLines } from "./lines";
import FilledField from "@/components/Common/FilledField";

export const MASTER_DATA_NS = "components.Platform.MasterData";
const LISTS: readonly ListKey[] = ["entities", "locations", "departments", "grades", "leaveTypes", "payComponents"];
const TEXT_FIELDS = ["legalName", "currency", "timezone", "statutoryRegime"] as const;

type Load<T> = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: T };

/**
 * Platform console: generate the master / reference data a company needs to run (org structure, grades, leave types,
 * holidays, pay components, statutory references). Preview is read-only; generate only inserts missing rows.
 */
export default function MasterDataConsole() {
  const { t, locale } = useTranslation();
  const k = useCallback((key: string, params?: Record<string, string | number>) => t(MASTER_DATA_NS, key, params ?? {}), [t]);
  const [tenants, setTenants] = useState<Load<PlatformTenant[]>>({ status: "loading" });
  const [slug, setSlug] = useState("");
  const [defaults, setDefaults] = useState<Load<MasterDefaults>>({ status: "idle" });
  const [profile, setProfile] = useState<MasterProfileInput | null>(null);
  const [lists, setLists] = useState<Record<ListKey, string>>({ entities: "", locations: "", departments: "", grades: "", leaveTypes: "", payComponents: "" });
  const [result, setResult] = useState<Load<MasterResult>>({ status: "idle" });
  const [previewed, setPreviewed] = useState(false);
  const idempotency = useRef<string | null>(null);
  const regions = useMemo(() => new Intl.DisplayNames([locale], { type: "region" }), [locale]);
  const languages = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const nf = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  useEffect(() => {
    let active = true;
    void listTenants(k("err_tenants")).then((r) => { if (active) setTenants(r.ok ? { status: "ready", value: r.data } : { status: "error", message: r.error.message }); });
    return () => { active = false; };
  }, [k]);

  const loadDefaults = useCallback((tenant: string) => {
    setSlug(tenant); setResult({ status: "idle" }); setPreviewed(false); idempotency.current = null;
    if (!tenant) { setDefaults({ status: "idle" }); setProfile(null); return; }
    setDefaults({ status: "loading" });
    void fetchMasterDefaults(tenant, k("err_defaults")).then((r) => {
      if (!r.ok) { setDefaults({ status: "error", message: r.error.message }); return; }
      setDefaults({ status: "ready", value: r.data }); setProfile(r.data.profile);
      setLists(Object.fromEntries(LISTS.map((key) => [key, formatLines((r.data.profile[key] as Array<Record<string, unknown>>) ?? [], key)])) as Record<ListKey, string>);
    });
  }, [k]);

  const touch = (patch: Partial<MasterProfileInput>) => { setProfile((p) => (p ? { ...p, ...patch } : p)); setPreviewed(false); idempotency.current = null; };
  const body = (): MasterProfileInput | null => (profile ? { ...profile, ...Object.fromEntries(LISTS.map((key) => [key, parseLines(lists[key], key)])) } : null);

  const run = (generate: boolean) => {
    const payload = body();
    if (!payload) return;
    setResult({ status: "loading" });
    if (generate) idempotency.current ??= newIdempotencyKey();
    const request = generate ? generateMaster(payload, idempotency.current ?? newIdempotencyKey(), k("err_generate")) : previewMaster(payload, k("err_preview"));
    void request.then((r) => {
      setResult(r.ok ? { status: "ready", value: r.data } : { status: "error", message: r.error.message });
      if (r.ok && !generate) setPreviewed(true);
    });
  };

  const options = defaults.status === "ready" ? defaults.value.options : null;
  const busy = result.status === "loading";

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{k("page_title")}</h1>
          <p className={styles.muted}>{k("page_lead")}</p>
        </div>
      </header>
      <section className={styles.panel} aria-labelledby="md-company">
        <h2 id="md-company" className={styles.sectionTitle}>{k("section_company")}</h2>
        {tenants.status === "loading" && <StateLine tone="loading">{k("state_loading")}</StateLine>}
        {tenants.status === "error" && <ErrorBox message={tenants.message} />}
        {tenants.status === "ready" && tenants.value.length === 0 && <StateLine tone="empty">{k("empty_tenants")}</StateLine>}
        {tenants.status === "ready" && tenants.value.length > 0 && (
          <div className={styles.grid}>
            <FilledField as="select" id="md-tenant" label={k("field_tenant")} required value={slug} onChange={(e) => loadDefaults(e.target.value)}>
              <option value="">{k("option_select")}</option>
              {tenants.value.map((tn) => <option key={tn.slug} value={tn.slug}>{tn.name}</option>)}
            </FilledField>
          </div>
        )}
        {defaults.status === "loading" && <StateLine tone="loading">{k("state_loading")}</StateLine>}
        {defaults.status === "error" && <ErrorBox message={defaults.message} onRetry={() => loadDefaults(slug)} retryLabel={k("action_retry")} />}
        {profile && options && (
          <div className={styles.grid}>
            {TEXT_FIELDS.map((field) => (
              <FilledField key={field} id={`md-${field}`} label={k(`field_${field}`)} required value={String(profile[field] ?? "")} onChange={(e) => touch({ [field]: e.target.value })} />
            ))}
            {(["country", "holidayRegion"] as const).map((field) => (
              <FilledField as="select" key={field} id={`md-${field}`} label={k(`field_${field}`)} value={String(profile[field] ?? "")} onChange={(e) => touch({ [field]: e.target.value })}>
                {options.countries.map((c) => <option key={c} value={c}>{regions.of(c) ?? c}</option>)}
              </FilledField>
            ))}
            <FilledField id="md-fy" label={k("field_fiscalYearStartMonth")} type="number" min={1} max={12} step={1} value={Number(profile.fiscalYearStartMonth ?? 1)} onChange={(e) => touch({ fiscalYearStartMonth: Number(e.target.value) })} />
            <FilledField as="select" id="md-default-locale" label={k("field_defaultLocale")} value={profile.defaultLocale} onChange={(e) => touch({ defaultLocale: e.target.value, locales: [...new Set([...profile.locales, e.target.value])] })}>
              {options.locales.map((l) => <option key={l} value={l}>{languages.of(l) ?? l}</option>)}
            </FilledField>
            <fieldset className={`${styles.fieldset} ${styles.wide}`}>
              <legend className={styles.legend}>{k("field_locales")}</legend>
              <div className={styles.checks}>
                {options.locales.map((l) => (
                  <label key={l} className={styles.check}>
                    <input type="checkbox" checked={profile.locales.includes(l)} disabled={l === profile.defaultLocale}
                      onChange={(e) => touch({ locales: e.target.checked ? [...profile.locales, l] : profile.locales.filter((x) => x !== l) })} />
                    {languages.of(l) ?? l}
                  </label>
                ))}
              </div>
            </fieldset>
            {LISTS.map((key) => (
              <FilledField as="textarea" key={key} id={`md-${key}`} className={styles.wide} label={k(`list_${key}`)} rows={Math.min(10, Math.max(3, lists[key].split("\n").length + 1))} value={lists[key]}
                hint={k("hint_columns", { columns: LIST_COLUMNS[key].map((c) => k(`col_${c}`)).join(" | ") })}
                onChange={(e) => { setLists((s) => ({ ...s, [key]: e.target.value })); setPreviewed(false); idempotency.current = null; }} />
            ))}
          </div>
        )}
        {profile && (
          <div className={styles.footer}>
            <p className={styles.muted}>{previewed ? k("hint_ready") : k("hint_preview_first")}</p>
            <div className={styles.actions}>
              <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => run(false)}>{k("action_preview")}</button>
              <button type="button" className={styles.btnPrimary} disabled={busy || !previewed} onClick={() => run(true)}>{k("action_generate")}</button>
            </div>
          </div>
        )}
      </section>
      {result.status === "loading" && <StateLine tone="loading">{k("state_running")}</StateLine>}
      {result.status === "error" && <ErrorBox message={result.message} />}
      {result.status === "ready" && (
        <section className={styles.panel} aria-labelledby="md-result" aria-live="polite">
          <h2 id="md-result" className={styles.sectionTitle}>{result.value.write ? k("result_generated") : k("result_preview")}</h2>
          <PagedRows rows={result.value.tables}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th scope="col">{k("col_table")}</th><th scope="col" className={styles.num}>{k("col_planned")}</th><th scope="col" className={styles.num}>{k("col_existing")}</th><th scope="col" className={styles.num}>{result.value.write ? k("col_inserted") : k("col_to_insert")}</th></tr></thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={row.table}>
                    <td>{k(`table_${row.table}`)}</td>
                    <td className={styles.num}>{nf.format(row.planned)}</td>
                    <td className={styles.num}>{nf.format(row.existing)}</td>
                    <td className={styles.num}>{nf.format(result.value.write ? row.inserted : row.planned - row.existing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>{pager}</>)}</PagedRows>
        </section>
      )}
    </div>
  );
}

"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useRef, useState } from "react";
import { newIdempotencyKey, previewDemoData, runDemoData } from "./client";
import { ErrorBox, StateLine, fieldId } from "./Field";
import LegalEntitySelect from "./LegalEntitySelect";
import type { DemoT } from "./i18n";
import { buildCleanupRequest, confirmationPhrase, isScopeComplete } from "./options";
import { deletionRows, formatCount } from "./report";
import ReportView from "./ReportView";
import type { CleanupScope, DemoDataReport, PlatformTenant, RunMode } from "./types";
import styles from "./DemoData.module.css";
import FilledField from "@/components/Common/FilledField";

type CleanMode = Exclude<RunMode, "seed">;
type ScopeKind = CleanupScope["kind"];

/** Keys of the lists shown for each mode: what is kept and what is deleted. */
const KEPT_KEYS: Record<CleanMode, readonly string[]> = {
  "clean-demo": ["kept_real_records", "kept_master_data"],
  "clean-transactional": ["kept_tenant", "kept_entities", "kept_org", "kept_employees", "kept_policies", "kept_users"],
};
const DELETED_KEYS: Record<CleanMode, readonly string[]> = {
  "clean-demo": ["deleted_demo_people", "deleted_demo_transactions", "deleted_demo_documents"],
  "clean-transactional": ["deleted_attendance", "deleted_leave", "deleted_payroll", "deleted_claims", "deleted_workflow", "deleted_documents"],
};

function buildScope(kind: ScopeKind, tenantSlug: string, entityId: string): CleanupScope {
  if (kind === "all") return { kind };
  if (kind === "legal_entity") return { kind, tenantSlug, legalEntityId: entityId };
  return { kind, tenantSlug };
}

/** Destructive cleanup: choose scope and mode, review the dry-run counts, type the confirmation, then delete. */
export default function CleanupPanel({ tenants, k, locale, onRun }: { tenants: readonly PlatformTenant[]; k: DemoT; locale: string; onRun: () => void }) {
  const [kind, setKind] = useState<ScopeKind>("tenant");
  const [tenantSlug, setTenantSlug] = useState("");
  const [entityId, setEntityId] = useState("");
  const [mode, setMode] = useState<CleanMode | null>(null);
  const [preview, setPreview] = useState<DemoDataReport | null>(null);
  const [result, setResult] = useState<DemoDataReport | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const runKey = useRef<string | null>(null);

  const scope = buildScope(kind, tenantSlug, entityId);
  const ready = isScopeComplete(scope);
  const selectedTenant = tenants.find((tenant) => tenant.slug === tenantSlug);
  // The server expects the organisation reference (or ALL); the admin may type the organisation name, which maps to it.
  const phrase = confirmationPhrase(scope);
  const typed = confirm.trim();
  const shownPhrase = scope.kind === "all" ? phrase : selectedTenant?.name ?? phrase;
  const confirmed = typed === phrase || (scope.kind !== "all" && typed === shownPhrase);

  const reset = () => { setPreview(null); setResult(null); setConfirm(""); setProblem(null); runKey.current = null; };

  const dryRun = async (next: CleanMode) => {
    reset();
    setMode(next);
    setBusy(true);
    const response = await previewDemoData(buildCleanupRequest(next, scope, true, ""), k("err_request"));
    setBusy(false);
    if (response.ok) setPreview(response.data);
    else setProblem(response.error.message);
  };

  const execute = async () => {
    if (!mode || !preview || !confirmed) return;
    runKey.current ??= newIdempotencyKey();
    setBusy(true);
    setProblem(null);
    const response = await runDemoData(buildCleanupRequest(mode, scope, false, phrase), runKey.current, k("err_request"));
    setBusy(false);
    if (response.ok) { setResult(response.data); setPreview(null); setConfirm(""); runKey.current = null; onRun(); }
    else setProblem(response.error.message);
  };

  const rows = preview ? deletionRows(preview.perTable) : [];
  const total = rows.reduce((sum, row) => sum + row.deleted, 0);

  return (
    <section className={styles.dangerZone} aria-labelledby="demo-cleanup-title">
      <h2 id="demo-cleanup-title" className={styles.sectionTitle}>{k("danger_title")}</h2>
      <p className={styles.muted}>{k("danger_lead")}</p>
      <p className={styles.muted}>{k("cleanup_lead")}</p>

      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>{k("label_scope")}</legend>
        <div className={styles.radios}>
          {(["tenant", "legal_entity", "all"] as const).map((value) => (
            <label key={value} className={styles.check}>
              <input type="radio" name="cleanupScope" checked={kind === value} onChange={() => { setKind(value); reset(); setMode(null); }} />
              {k(`scope_kind_${value}`)}
            </label>
          ))}
        </div>
        <div className={styles.grid}>
          {kind !== "all" && (
            <FilledField as="select" id={fieldId("cleanupTenant")} name="cleanupTenant" label={k("label_tenant")} required value={tenantSlug} onChange={(e) => { setTenantSlug(e.target.value); reset(); setMode(null); }}>
              <option value="">{k("label_choose")}</option>
              {tenants.map((tenant) => <option key={tenant.id} value={tenant.slug}>{tenant.name}</option>)}
            </FilledField>
          )}
          {kind === "legal_entity" && (
            <LegalEntitySelect name="cleanupEntity" label={k("label_legal_entity")} hint={k("hint_cleanup_entity_pick")} required tenantId={selectedTenant?.id ?? null} value={entityId} onChange={(id) => { setEntityId(id); reset(); setMode(null); }} k={k} />
          )}
        </div>
        {kind === "all" && <p className={styles.alert}>{k("scope_all_warning")}</p>}
      </fieldset>

      <div className={styles.actions}>
        <button type="button" className={styles.btnDanger} disabled={!ready || busy} onClick={() => void dryRun("clean-demo")}>{k("action_remove_demo")}</button>
        <button type="button" className={styles.btnDanger} disabled={!ready || busy} onClick={() => void dryRun("clean-transactional")}>{k("action_reset_transactional")}</button>
      </div>
      {!ready && <p className={styles.msg}>{k("hint_choose_scope")}</p>}
      {busy && <StateLine tone="loading">{preview ? k("state_deleting") : k("state_counting")}</StateLine>}
      <ErrorBox message={problem} />

      {mode && preview && (
        <div className={styles.split} aria-live="polite">
          <h3 className={styles.sectionTitle}>{k(`cleanup_review_${mode === "clean-demo" ? "demo" : "transactional"}`)}</h3>
          <div className={styles.lists}>
            <div className={styles.info}><strong>{k("label_kept")}</strong><ul>{KEPT_KEYS[mode].map((key) => <li key={key}>{k(key)}</li>)}</ul></div>
            <div className={styles.alert}><strong>{k("label_deleted")}</strong><ul>{DELETED_KEYS[mode].map((key) => <li key={key}>{k(key)}</li>)}</ul></div>
          </div>
          {rows.length === 0 ? <StateLine tone="empty">{k("empty_nothing_to_delete")}</StateLine> : (
            <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
              <table className={styles.table}>
                <caption className={styles.msg}>{k("caption_delete_counts", { total: formatCount(total, locale) })}</caption>
                <thead><tr><th scope="col">{k("col_table")}</th><th scope="col" className={styles.num}>{k("col_deleted")}</th></tr></thead>
                <tbody>{pageRows.map((row) => <tr key={row.table}><td className={styles.code}>{row.table}</td><td className={styles.num}>{formatCount(row.deleted, locale)}</td></tr>)}</tbody>
              </table>
            </div>{pager}</>)}</PagedRows>
          )}
          {preview.warnings.length > 0 && <div className={styles.info}><ul>{preview.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
          {rows.length > 0 && (
            <>
              <FilledField id={fieldId("cleanupConfirm")} name="cleanupConfirm" label={k("label_confirm", { phrase: shownPhrase })} required hint={k("hint_confirm", { phrase: shownPhrase })}
                autoComplete="off" spellCheck={false} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              <div className={styles.actions}>
                <button type="button" className={styles.btnDanger} disabled={busy || !confirmed} onClick={() => void execute()}>{k("action_delete_now", { total: formatCount(total, locale) })}</button>
                <button type="button" className={styles.btnGhost} disabled={busy} onClick={() => { reset(); setMode(null); }}>{k("action_cancel")}</button>
              </div>
            </>
          )}
        </div>
      )}
      {result && <ReportView report={result} k={k} locale={locale} headingId="demo-cleanup-report" />}
    </section>
  );
}

"use client";

import { fetchAllPeople } from "@/lib/http/people-pages";

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type FormEvent } from "react";
import { GitBranch, History, Plus } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import {
  RECORDABLE_MOVES,
  type CareerEntry, type CareerStint, type CareerTreeNode, type CareerView, type Company, type CompanyKind, type MovementType,
} from "@/lib/career";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./CareerHistory.module.css";
import own from './CareerHistory.module.css';

export type CareerPayload = {
  employee: { id: string; employeeCode: string; name: string; designation: string | null; status: string | null; exitedOn: string | null };
  entries: CareerEntry[];
  companies: Company[];
  view: CareerView;
  today: string;
  canRecord: boolean;
};

type Load = { state: "loading" } | { state: "missing"; message: string } | { state: "error"; message: string } | { state: "ready"; data: CareerPayload };

export const CAREER_NS = "components.People.CareerHistory";
type Translate = (namespace: string, key: string, params?: Record<string, string | number>) => string;

export const movementLabel = (t: Translate, type: MovementType): string => t(CAREER_NS, `move_${type}`);
export const companyKindLabel = (t: Translate, kind: CompanyKind): string => t(CAREER_NS, `kind_${kind}`);

/** Elapsed time as years and months in the active language; `months` may be fractional. */
export function careerDuration(t: Translate, months: number): string {
  const whole = Math.floor(months + MONTH_ROUNDING);
  if (whole < 1) return t(CAREER_NS, "duration_less");
  const years = Math.floor(whole / MONTHS_PER_YEAR);
  const rest = whole % MONTHS_PER_YEAR;
  const parts: string[] = [];
  if (years) parts.push(t(CAREER_NS, "duration_years", { count: years }));
  if (rest) parts.push(t(CAREER_NS, "duration_months", { count: rest }));
  return parts.join(" ");
}

const PALETTE = Array.from({ length: 8 }, (_, index) => `var(--hue-${index + 1})`);
const MONTHS_PER_YEAR = 12;
const MONTH_ROUNDING = 0.05;
const DATE_PREFIX_LENGTH = 10;

/** A calendar day (YYYY-MM-DD or ISO timestamp) in the given locale; the day is never shifted by time zone. */
export function formatDay(date: string | null | undefined, locale?: string): string {
  if (!date) return "";
  const [year, month, day] = date.slice(0, DATE_PREFIX_LENGTH).split("-").map(Number);
  if (!year || !month || !day) return "";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function stintPeriod(stint: Pick<CareerStint, "effectiveFrom" | "endsOn" | "current" | "months">, t: Translate, locale: string): string {
  return `${formatDay(stint.effectiveFrom, locale)} – ${stint.current ? t(CAREER_NS, "present") : formatDay(stint.endsOn, locale)} · ${careerDuration(t, stint.months)}`;
}

/** Fetches the career of one employee (database id or employee code). */
export async function fetchCareer(employeeRef: string): Promise<{ ok: true; data: CareerPayload } | { ok: false; status: number; message: string }> {
  // An empty message means the server gave none; the caller shows its own localized copy.
  const response = await fetch(`/api/v1/career-history/${encodeURIComponent(employeeRef)}`, { cache: "no-store", credentials: "same-origin" }).catch(() => null);
  if (!response) return { ok: false, status: 0, message: "" };
  const body = await response.json().catch(() => null);
  if (!response.ok) return { ok: false, status: response.status, message: body?.error?.message ?? "" };
  return { ok: true, data: body.data as CareerPayload };
}

type FormState = { mode: "move" } | { mode: "correct"; entry: CareerStint };

export default function CareerHistory({ employeeRef }: { employeeRef: string | null }) {
  const { t, locale } = useTranslation();
  const T: Translate = t;
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [layout, setLayout] = useState<"timeline" | "tree">("timeline");
  const [form, setForm] = useState<FormState | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!employeeRef) return;
    let active = true;
    fetchCareer(employeeRef).then((result) => {
      if (!active) return;
      if ("data" in result) setLoad({ state: "ready", data: result.data });
      else if (result.status === 404) setLoad({ state: "missing", message: result.message });
      else setLoad({ state: "error", message: result.message });
    });
    return () => { active = false; };
  }, [employeeRef, version]);

  const colours = useMemo(() => {
    const map = new Map<string, string>();
    if (load.state !== "ready") return map;
    for (const stint of load.data.view.stints) {
      const key = stint.companyId ?? stint.companyName ?? "none";
      if (!map.has(key)) map.set(key, PALETTE[map.size % PALETTE.length]!);
    }
    return map;
  }, [load]);

  const reload = useCallback(() => { setForm(null); setVersion((value) => value + 1); }, []);

  // A movement recorded elsewhere (Transfer or promote) changes the history: reload it.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ employeeId?: string }>).detail;
      if (!detail?.employeeId || detail.employeeId === employeeRef) setVersion((value) => value + 1);
    };
    window.addEventListener("nucleus:people-changed", onChanged);
    return () => window.removeEventListener("nucleus:people-changed", onChanged);
  }, [employeeRef]);

  if (!employeeRef) return <p className={styles.notice}>{t(CAREER_NS, "no_record")}</p>;
  if (load.state === "loading") return <p className={styles.notice} role="status">{t(CAREER_NS, "loading")}</p>;
  if (load.state === "missing") return <p className={styles.notice}>{t(CAREER_NS, "no_record")}</p>;
  if (load.state === "error") return <div className={styles.alert} role="alert">{load.message || t(CAREER_NS, "load_failed")}</div>;

  const { data } = load;
  const { view } = data;
  const colourOf = (stint: { companyId: string | null; companyName: string | null }) => colours.get(stint.companyId ?? stint.companyName ?? "none") ?? PALETTE[0]!;

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.segment} role="group" aria-label={t(CAREER_NS, "layout_aria")}>
          <button type="button" aria-pressed={layout === "timeline"} onClick={() => setLayout("timeline")}><History size={14} /> {t(CAREER_NS, "timeline")}</button>
          <button type="button" aria-pressed={layout === "tree"} onClick={() => setLayout("tree")}><GitBranch size={14} /> {t(CAREER_NS, "tree")}</button>
        </div>
        {data.canRecord && !data.employee.exitedOn && (
          <button data-intent="primary" type="button" className={styles.primary} onClick={() => setForm({ mode: "move" })}><Plus size={14} /> {t(CAREER_NS, "record_move")}</button>
        )}
      </div>

      {form && <MoveForm data={data} form={form} onCancel={() => setForm(null)} onSaved={reload} />}

      {view.stints.length === 0 ? (
        <p className={styles.notice}>{t(CAREER_NS, "no_history")}</p>
      ) : (
        <>
          <div className={styles.totals}>
            <div className={styles.total}><span>{t(CAREER_NS, data.employee.exitedOn ? "total_exited" : "total_in")}</span><strong>{careerDuration(T, view.totals.months)}</strong></div>
            <div className={styles.total}><span>{t(CAREER_NS, "companies")}</span><strong>{view.totals.companies}</strong></div>
            <div className={styles.total}><span>{t(CAREER_NS, "positions")}</span><strong>{view.totals.positions}</strong></div>
            <div className={styles.total}><span>{t(CAREER_NS, "promotions")}</span><strong>{view.totals.promotions}</strong></div>
          </div>
          {layout === "timeline" ? (
            <ol className={styles.timeline} aria-label={t(CAREER_NS, "timeline_aria")}>
              {data.employee.exitedOn && <li className={styles.event}><span className={`${styles.dot} ${styles.dotExit}`} /><p className={styles.exit}>{t(CAREER_NS, "left_group", { date: formatDay(data.employee.exitedOn, locale) })}</p></li>}
              {[...view.stints].reverse().map((stint) => (
                <li key={stint.id} className={styles.event}>
                  <span className={styles.dot} style={{ "--dot": colourOf(stint) } as CSSProperties} aria-hidden="true" />
                  <div className={styles.eventHead}>
                    <h4 className={styles.eventTitle}>{stint.designation ?? t(CAREER_NS, "no_designation")}{stint.grade ? ` · ${stint.grade}` : ""}</h4>
                    <span className={styles.when}>{stintPeriod(stint, T, locale)}</span>
                  </div>
                  <div className={styles.path}>{(stint.companyPath.length ? stint.companyPath : [t(CAREER_NS, "company_missing")]).map((name, index) => <span key={`${name}-${index}`}>{name}</span>)}</div>
                  <div className={styles.meta}>{[stint.department, stint.location, stint.managerName ? t(CAREER_NS, "reports_to_name", { name: stint.managerName }) : null].filter(Boolean).join(" · ") || t(CAREER_NS, "no_dept_loc")}</div>
                  <div className={styles.badges}>
                    <span className={`${styles.badge} ${styles.badgeMove}`}>{movementLabel(T, stint.movementType)}</span>
                    {stint.current && <span className={`${styles.badge} ${styles.badgeCurrent}`}>{t(CAREER_NS, "current")}</span>}
                    {stint.corrected && <span className={styles.badge}>{t(CAREER_NS, "corrected")}</span>}
                  </div>
                  {stint.changes.length > 0 && <ul className={styles.changes}>{stint.changes.map((change) => <li key={change}>{change}</li>)}</ul>}
                  {stint.reason && <p className={styles.reason}>{stint.reason}</p>}
                  <div className={styles.footnote}>
                    <span>{t(CAREER_NS, stint.recordedBy ? "recorded_by" : "recorded_on", { source: sourceLabel(T, stint.source), name: stint.recordedBy ?? "", date: formatDay(stint.recordedAt, locale) })}</span>
                    {data.canRecord && <button type="button" className={styles.link} onClick={() => setForm({ mode: "correct", entry: stint })}>{t(CAREER_NS, "correct_entry")}</button>}
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <ul className={styles.tree} aria-label={t(CAREER_NS, "tree_aria")}>
              <TreeNode node={view.tree} colourFor={(id) => colours.get(id.replace(/^company:/, "")) ?? null} />
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const SOURCE_KEYS = ["backfill", "record_created", "profile_edit", "history", "correction"];

function sourceLabel(t: Translate, source: string): string {
  return t(CAREER_NS, SOURCE_KEYS.includes(source) ? `source_${source}` : "source_default");
}

function TreeNode({ node, colourFor }: { node: CareerTreeNode; colourFor: (id: string) => string | null }) {
  const { t, locale } = useTranslation();
  const T: Translate = t;
  const className = node.kind === "group" ? styles.cardGroup : node.kind === "company" ? styles.cardCompany : `${styles.cardRole} ${node.current ? styles.current : ""}`;
  const colour = node.kind === "company" ? colourFor(node.id) : null;
  return (
    <li className={styles.node}>
      <div className={`${styles.card} ${className}`} style={colour ? ({ "--dot": colour } as CSSProperties) : undefined}>
        <span className={styles.cardTitle}>{node.current ? t(CAREER_NS, "label_current", { label: node.label }) : node.label}</span>
        {node.kind === "role" ? (
          <span className={styles.cardMeta}>
            {[node.detail, `${formatDay(node.from, locale)} – ${node.current ? t(CAREER_NS, "present") : formatDay(node.to, locale)}`, careerDuration(T, node.months ?? 0)].filter(Boolean).join(" · ")}
            {node.movementType && node.movementType !== "joined" ? ` · ${movementLabel(T, node.movementType)}` : ""}
          </span>
        ) : (
          <span className={styles.cardMeta}>{[node.detail, node.months ? t(CAREER_NS, "in_total", { duration: careerDuration(T, node.months) }) : null].filter(Boolean).join(" · ")}</span>
        )}
      </div>
      {node.children.length > 0 && <ul>{node.children.map((child) => <TreeNode key={child.id} node={child} colourFor={colourFor} />)}</ul>}
    </li>
  );
}

type PersonOption = { id: string; name: string; code: string };

function companyLabel(company: Company, companies: Company[], t: Translate): string {
  const byId = new Map(companies.map((item) => [item.id, item]));
  const path: string[] = [];
  const seen = new Set<string>();
  let cursor: Company | undefined = company;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.unshift(cursor.name);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return t(CAREER_NS, "company_option", { path: path.join(" › "), kind: companyKindLabel(t, company.kind) });
}

function MoveForm({ data, form, onCancel, onSaved }: { data: CareerPayload; form: FormState; onCancel: () => void; onSaved: () => void }) {
  const { t, locale } = useTranslation();
  const T: Translate = t;
  const correcting = form.mode === "correct" ? form.entry : null;
  const latest = data.view.stints[data.view.stints.length - 1];
  const base = correcting ?? latest;
  const isFirst = correcting ? data.view.stints[0]?.id === correcting.id : false;
  const [people, setPeople] = useState<PersonOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetchAllPeople<{ id: string; firstName?: string; lastName?: string; employeeCode?: string }>({ cache: "no-store" })
      .then((result) => {
        if (!active || !result.ok) return;
        setPeople(result.rows
          .filter((item: { id: string }) => item.id !== data.employee.id)
          .map((item: { id: string; firstName?: string; lastName?: string; employeeCode?: string }) => ({ id: item.id, name: `${item.firstName ?? ""} ${item.lastName ?? ""}`.trim(), code: item.employeeCode ?? "" })));
      })
      .catch(() => {});
    return () => { active = false; };
  }, [data.employee.id]);

  const typeOptions: MovementType[] = correcting ? (isFirst ? ["joined"] : [...RECORDABLE_MOVES, "updated"]) : [...RECORDABLE_MOVES];
  const companies = data.companies.filter((company) => company.status === "active" || company.id === base?.companyId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (key: string) => {
      const value = String(values.get(key) ?? "").trim();
      return value === "" ? null : value;
    };
    const body = {
      movementType: String(values.get("movementType")),
      effectiveFrom: String(values.get("effectiveFrom")),
      companyId: text("companyId"),
      designation: text("designation"),
      grade: text("grade"),
      department: text("department"),
      location: text("location"),
      managerId: text("managerId"),
      reason: String(values.get("reason") ?? "").trim(),
    };
    setBusy(true);
    setError("");
    const url = correcting
      ? `/api/v1/career-history/${encodeURIComponent(data.employee.id)}/corrections/${encodeURIComponent(correcting.id)}`
      : `/api/v1/career-history/${encodeURIComponent(data.employee.id)}`;
    const response = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      const json = await response?.json().catch(() => null);
      setError(json?.error?.message ?? t(CAREER_NS, "save_failed"));
      return;
    }
    window.dispatchEvent(new CustomEvent("nucleus:career-changed", { detail: { employeeId: data.employee.id } }));
    onSaved();
  }

  return (
    <form className={styles.form} onSubmit={submit} aria-label={t(CAREER_NS, correcting ? "correct_aria" : "record_move")}>
      <h4>{correcting ? t(CAREER_NS, "correct_title", { designation: correcting.designation ?? t(CAREER_NS, "entry_fallback"), date: formatDay(correcting.effectiveFrom, locale) }) : t(CAREER_NS, "record_move")}</h4>
      {correcting && <p className={`${styles.meta ?? ''} ${own.metaDynMargin}`} >{t(CAREER_NS, "correct_note")}</p>}
      {!correcting && <p className={`${styles.meta ?? ''} ${own.metaDynMargin}`} >{t(CAREER_NS, "record_note")}</p>}
      {error && <div className={styles.alert} role="alert">{error}</div>}
      <div className={styles.grid}>
        <FilledField as="select" id="career-movementType" name="movementType" label={t(CAREER_NS, "f_type")} defaultValue={correcting?.movementType ?? "promotion"} required>
          {typeOptions.map((type) => <option key={type} value={type}>{movementLabel(T, type)}</option>)}
        </FilledField>
        <FilledField id="career-effectiveFrom" type="date" name="effectiveFrom" label={t(CAREER_NS, "f_effective")} required max={data.today} defaultValue={correcting?.effectiveFrom ?? data.today} />
        <FilledField as="select" id="career-companyId" name="companyId" label={t(CAREER_NS, "f_company")} defaultValue={base?.companyId ?? ""}
          hint={data.companies.length === 0 ? t(CAREER_NS, "no_companies_hint") : undefined}>
          <option value="">{t(CAREER_NS, "not_recorded")}</option>
          {companies.map((company) => <option key={company.id} value={company.id}>{companyLabel(company, data.companies, T)}</option>)}
        </FilledField>
        <FilledField id="career-designation" name="designation" label={t(CAREER_NS, "f_designation")} maxLength={120} defaultValue={base?.designation ?? ""} />
        <FilledField id="career-grade" name="grade" label={t(CAREER_NS, "f_grade")} maxLength={40} defaultValue={base?.grade ?? ""} />
        <FilledField id="career-department" name="department" label={t(CAREER_NS, "f_department")} maxLength={80} defaultValue={base?.department ?? ""} />
        <FilledField id="career-location" name="location" label={t(CAREER_NS, "f_location")} maxLength={80} defaultValue={base?.location ?? ""} />
        <FilledField as="select" id="career-managerId" name="managerId" label={t(CAREER_NS, "f_reports_to")} defaultValue={base?.managerId ?? ""}>
          <option value="">{t(CAREER_NS, "no_manager")}</option>
          {base?.managerId && !people.some((person) => person.id === base.managerId) && <option value={base.managerId}>{base.managerName ?? t(CAREER_NS, "current_manager")}</option>}
          {people.map((person) => <option key={person.id} value={person.id}>{person.code ? t(CAREER_NS, "person_with_code", { name: person.name, code: person.code }) : person.name}</option>)}
        </FilledField>
      </div>
      <FilledField as="textarea" id="career-reason" name="reason" label={t(CAREER_NS, "f_reason")} required minLength={5} maxLength={1000} hint={t(CAREER_NS, correcting ? "reason_ph_correct" : "reason_ph_record")} />
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={onCancel}>{t(CAREER_NS, "cancel")}</button>
        <button data-intent="success" type="submit" className={styles.primary} disabled={busy}>{busy ? t(CAREER_NS, "saving") : t(CAREER_NS, correcting ? "save_correction" : "record_move_submit")}</button>
      </div>
    </form>
  );
}

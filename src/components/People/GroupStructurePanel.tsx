"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Building2, Plus } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { COMPANY_KINDS, type Company } from "@/lib/career";
import { companyKindLabel } from "./CareerHistory";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./CareerHistory.module.css";
import own from './GroupStructurePanel.module.css';
import { userErrorMessage } from "@/lib/errors/user-message";

const NS = "components.People.GroupStructure";
const KNOWN_STATUSES = ["active", "inactive", "archived", "closed"];
const HTTP_FORBIDDEN = 403;

type CompanyRow = Company & { headcount: number };
type TreeItem = CompanyRow & { children: TreeItem[] };

function buildTree(companies: CompanyRow[]): TreeItem[] {
  const items = new Map(companies.map((company) => [company.id, { ...company, children: [] as TreeItem[] }]));
  const roots: TreeItem[] = [];
  for (const item of items.values()) {
    const parent = item.parentId ? items.get(item.parentId) : undefined;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }
  const sort = (list: TreeItem[]) => { list.sort((a, b) => a.name.localeCompare(b.name)); list.forEach((item) => sort(item.children)); };
  sort(roots);
  return roots;
}

/** Descendants of a company (it cannot be moved under any of them). */
function descendantIds(companies: CompanyRow[], id: string): Set<string> {
  const result = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const company of companies) {
      if (company.parentId && result.has(company.parentId) && !result.has(company.id)) { result.add(company.id); grew = true; }
    }
  }
  return result;
}

/**
 * The group's companies as a tree (People › Legal entities). Owners and administrators can add a
 * company or move one under another parent; everyone with access to People can read it.
 */
export default function GroupStructurePanel() {
  const { t } = useTranslation();
  const kindLabel = (kind: Company["kind"]) => companyKindLabel(t, kind);
  const [companies, setCompanies] = useState<CompanyRow[] | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<CompanyRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/organization/companies", { cache: "no-store", credentials: "same-origin" })
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!active) return;
        if (!response.ok) setError(body?.error?.message ?? t(NS, "load_failed"));
        else setCompanies(body.data as CompanyRow[]);
      })
      .catch(() => active && setError(t(NS, "load_failed")));
    return () => { active = false; };
  }, [version, t]);

  const tree = useMemo(() => buildTree(companies ?? []), [companies]);

  async function send(url: string, method: "POST" | "PATCH", body: unknown) {
    setBusy(true);
    setError("");
    const response = await fetch(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      setError(response?.status === HTTP_FORBIDDEN ? t(NS, "forbidden") : userErrorMessage(response ?? new TypeError("network")));
      return false;
    }
    setAdding(false);
    setMoving(null);
    setVersion((value) => value + 1);
    return true;
  }

  function addCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = (key: string) => String(values.get(key) ?? "").trim();
    void send("/api/v1/organization/companies", "POST", {
      name: text("name"), code: text("code"), parentId: text("parentId") || null, kind: text("kind"), industry: text("industry") || null,
    });
  }

  function moveCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!moving) return;
    const values = new FormData(event.currentTarget);
    void send(`/api/v1/organization/companies/${moving.id}`, "PATCH", {
      parentId: String(values.get("parentId") ?? "") || null,
      kind: String(values.get("kind")),
      reason: String(values.get("reason") ?? "").trim(),
    });
  }

  const renderItem = (item: TreeItem) => (
    <li key={item.id} className={styles.node}>
      <div className={`${styles.card} ${styles.cardCompany}`}>
        <span className={styles.cardTitle}>{item.code ? t(NS, "name_with_code", { name: item.name, code: item.code }) : item.name}</span>
        <span className={styles.cardMeta}>
          {[kindLabel(item.kind), item.industry, t(NS, "active_employees", { count: item.headcount }), item.status !== "active" ? (KNOWN_STATUSES.includes(item.status) ? t(NS, `status_${item.status}`) : item.status) : null].filter(Boolean).join(" · ")}
          {" · "}<button type="button" className={styles.link} onClick={() => { setMoving(item); setAdding(false); }}>{t(NS, "move")}</button>
        </span>
      </div>
      {item.children.length > 0 && <ul>{item.children.map(renderItem)}</ul>}
    </li>
  );

  return (
    <section className={own.dynBorderBorderRadius}  aria-labelledby="group-structure-title">
      <div className={`${styles.toolbar ?? ''} ${own.toolbarDynMarginBottom}`} >
        <div>
          <h3 id="group-structure-title" className={own.dynMarginDisplay} ><Building2 size={18} /> {t(NS, "title")}</h3>
          <p className={`${styles.meta ?? ''} ${own.metaDynMargin}`} >{t(NS, "lead")}</p>
        </div>
        <button data-intent="primary" type="button" className={styles.primary} onClick={() => { setAdding((value) => !value); setMoving(null); }}><Plus size={14} /> {t(NS, "add_company")}</button>
      </div>
      {error && <div className={`${styles.alert ?? ''} ${own.toolbarDynMarginBottom}`} role="alert" >{error}</div>}

      {adding && (
        <form className={`${styles.form ?? ''} ${own.toolbarDynMarginBottom}`} onSubmit={addCompany}  aria-label={t(NS, "add_aria")}>
          <div className={styles.grid}>
            <FilledField id="group-company-name" name="name" label={t(NS, "f_company_name")} required minLength={2} maxLength={200} />
            <FilledField id="group-company-code" name="code" label={t(NS, "f_code")} required maxLength={40} pattern="[A-Za-z0-9._\-]+" title={t(NS, "code_title")} />
            <FilledField as="select" id="group-company-kind" name="kind" label={t(NS, "f_kind")} defaultValue={companies?.length ? "subsidiary" : "holding"}>{COMPANY_KINDS.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}</FilledField>
            <FilledField as="select" id="group-company-parent" name="parentId" label={t(NS, "f_parent")} defaultValue="">
              <option value="">{t(NS, "none_top")}</option>
              {(companies ?? []).map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
            </FilledField>
            <FilledField id="group-company-industry" name="industry" label={t(NS, "f_industry")} maxLength={120} hint={t(NS, "industry_ph")} />
          </div>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => setAdding(false)}>{t(NS, "cancel")}</button>
            <button data-intent="primary" type="submit" className={styles.primary} disabled={busy}>{busy ? t(NS, "saving") : t(NS, "add_company")}</button>
          </div>
        </form>
      )}

      {moving && (
        <form className={`${styles.form ?? ''} ${own.toolbarDynMarginBottom}`} onSubmit={moveCompany}  aria-label={t(NS, "move_title", { name: moving.name })}>
          <h4>{t(NS, "move_title", { name: moving.name })}</h4>
          <div className={styles.grid}>
            <FilledField as="select" id="group-move-parent" name="parentId" label={t(NS, "f_parent")} defaultValue={moving.parentId ?? ""}>
              <option value="">{t(NS, "none_top")}</option>
              {(companies ?? []).filter((company) => !descendantIds(companies ?? [], moving.id).has(company.id)).map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
            </FilledField>
            <FilledField as="select" id="group-move-kind" name="kind" label={t(NS, "f_kind")} defaultValue={moving.kind}>{COMPANY_KINDS.map((kind) => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}</FilledField>
          </div>
          <FilledField as="textarea" id="group-move-reason" name="reason" label={t(NS, "f_reason")} required minLength={5} maxLength={500} hint={t(NS, "reason_ph")} />
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => setMoving(null)}>{t(NS, "cancel")}</button>
            <button data-intent="success" type="submit" className={styles.primary} disabled={busy}>{busy ? t(NS, "saving") : t(NS, "save")}</button>
          </div>
        </form>
      )}

      {companies === null && !error && <p className={styles.notice} role="status">{t(NS, "loading")}</p>}
      {companies !== null && companies.length === 0 && <p className={styles.notice}>{t(NS, "empty")}</p>}
      {tree.length > 0 && <ul className={styles.tree}>{tree.map(renderItem)}</ul>}
    </section>
  );
}

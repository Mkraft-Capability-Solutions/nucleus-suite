"use client";

import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";
import { PagedRows } from "@/components/Common/usePagedRows";
import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, FileText, History, Layers, MapPin, Network, Search, Users } from "lucide-react";
import GroupStructurePanel from "@/components/People/GroupStructurePanel";
import { useTranslation } from "@/context/I18nContext";
import { Avatar, Badge, EmptyState, ErrorState, Input, Panel, Select, SkeletonRows, cx, ui, type Tone } from "@/design/redesign/ui";
import {
  apiMessage, codeLabel, formatDate, formatDateTime, humanise, useDocuments, useOrgChart, usePositions, useSanctionedStrength,
  type AuditRow, type DocumentRow, type LocationRow, type OrgNode, type PeoplePayload, type PositionRow, type SanctionedRow,
} from "../data";
import type { PersonRow } from "./Directory";
import styles from "./Registers.module.css";
import KpiFigure from "@/components/Common/KpiFigure";
import { kpiFigureFor, kpiSplit, type KpiFigure as KpiFigureModel } from "@/components/Common/kpi-figure";
import own from './Registers.module.css';
import NotAvailable from "@/components/Common/NotAvailable";

const NS = "modules.CoreHr.Registers";
const MS_PER_DAY = 86_400_000;
const EXPIRY_WINDOW_DAYS = 30;
const DATE_PREFIX_LENGTH = 10;
const RECENT_JOINERS = 6;
const TREE_INDENT_PX = 20;
const AUDIT_LIMIT = 50;

/* ------------------------------------------------------------------ */
/* Overview                                                            */
/* ------------------------------------------------------------------ */

export function Overview({ data, people, onOpen, onShow }: {
  data: PeoplePayload | undefined; people: PersonRow[]; onOpen: (row: PersonRow) => void; onShow: (section: string) => void;
}) {
  const { t, locale } = useTranslation();
  const documents = useDocuments();
  const active = people.filter((row) => row.status === "active" && !row.sample);
  const noManager = active.filter((row) => !row.manager_name);
  const noDepartment = active.filter((row) => !row.department);
  const noEmail = active.filter((row) => !row.work_email);
  const [now] = useState(() => Date.now());
  const today = new Date(now).toISOString().slice(0, DATE_PREFIX_LENGTH);
  const in30 = new Date(now + EXPIRY_WINDOW_DAYS * MS_PER_DAY).toISOString().slice(0, DATE_PREFIX_LENGTH);
  const recentJoiners = [...active].filter((row) => row.joining_date && row.joining_date.slice(0, 10) <= today).sort((a, b) => (b.joining_date ?? "").localeCompare(a.joining_date ?? "")).slice(0, RECENT_JOINERS);
  const expiring = (documents.data ?? []).filter((row) => row.expires_on && row.expires_on.slice(0, 10) <= in30 && row.status !== "replaced");
  const pendingDocs = (documents.data ?? []).filter((row) => row.status === "pending_verification");
  const summary = data?.summary;

  const classCounts = new Map<string, number>();
  for (const row of active) if (row.worker_class) classCounts.set(row.worker_class, (classCounts.get(row.worker_class) ?? 0) + 1);
  const metrics: Array<{ label: string; value: ReactNode; detail: string; action?: () => void; figure?: KpiFigureModel; hue?: 1 | 2 | 3 | 4 }> = [
    { label: t(NS, "metric_active"), value: summary ? summary.activeEmployees.toLocaleString(locale) : t("common.not_available", "Not available"), detail: t(NS, "metric_active_detail"), action: () => onShow("directory"), figure: kpiSplit(classCounts), hue: 1 },
    { label: t(NS, "metric_open"), value: summary?.sanctionedOpen ?? t("common.not_available", "Not available"), detail: t(NS, summary?.sanctionedOpen === null ? "metric_open_none" : "metric_open_detail"), action: () => onShow("positions"), figure: kpiFigureFor({ value: summary?.sanctionedOpen, glyph: "desk" }), hue: 4 },
    { label: t(NS, "metric_docs"), value: summary?.verifiedPercent === null || summary?.verifiedPercent === undefined ? t("common.not_available", "Not available") : new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(summary.verifiedPercent / 100), detail: summary?.documentsTotal ? t(NS, "metric_docs_detail", { verified: summary.documentsVerified ?? 0, total: summary.documentsTotal }) : t(NS, "metric_docs_none"), action: () => onShow("documents"), figure: kpiFigureFor({ value: summary?.verifiedPercent, unit: "%" }), hue: 3 },
    { label: t(NS, "metric_changes"), value: summary?.auditEvents?.toLocaleString(locale) ?? t("common.not_available", "Not available"), detail: t(NS, "metric_changes_detail"), action: () => onShow("audit"), figure: kpiFigureFor({ value: summary?.auditEvents }), hue: 2 },
  ];

  const attentionItems: Array<{ label: string; count: number; tone: Tone; action: () => void }> = [
    { label: t(NS, "attn_no_manager"), count: noManager.length, tone: "warning", action: () => onShow("directory") },
    { label: t(NS, "attn_no_department"), count: noDepartment.length, tone: "warning", action: () => onShow("directory") },
    { label: t(NS, "attn_no_email"), count: noEmail.length, tone: "neutral", action: () => onShow("directory") },
    { label: t(NS, "attn_pending_docs"), count: pendingDocs.length, tone: "info", action: () => onShow("documents") },
    { label: t(NS, "attn_expiring_docs", { days: EXPIRY_WINDOW_DAYS }), count: expiring.length, tone: "danger", action: () => onShow("documents") },
  ];
  const attention = attentionItems.filter((item) => item.count > 0);

  return (
    <div className={styles.stack}>
      <div className={styles.metrics} role="list">
        {metrics.map((metric) => (
          <button key={metric.label} type="button" role="listitem" className={styles.metric} onClick={metric.action}>
            <span className={styles.metricLabel}>{metric.label}</span>
            <span className={styles.metricValueRow}>
              <span className={styles.metricValue}>{metric.value}</span>
              {metric.figure && metric.figure.kind !== "split" && <KpiFigure figure={metric.figure} hue={metric.hue} />}
            </span>
            {metric.figure?.kind === "split" && <KpiFigure figure={metric.figure} hue={metric.hue} labelFor={humanise} />}
            <span className={styles.metricDetail}>{metric.detail}</span>
          </button>
        ))}
      </div>
      <div className={ui.grid2}>
        <Panel title={t(NS, "attention_title")} subtitle={t(NS, "attention_subtitle")} flush highlight>
          {attention.length === 0 ? <EmptyState icon={AlertTriangle} title={t(NS, "attention_empty_title")}>{t(NS, "attention_empty_body")}</EmptyState> : (
            <ul className={styles.list}>
              {attention.map((item) => (
                <li key={item.label}>
                  <button type="button" className={styles.listButton} onClick={item.action}>
                    <span>{item.label}</span>
                    <Badge tone={item.tone}>{item.count}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={t(NS, "joiners_title")} subtitle={t(NS, "joiners_subtitle")} flush>
          {recentJoiners.length === 0 ? <EmptyState icon={Users} title={t(NS, "joiners_empty_title")}>{t(NS, "joiners_empty_body")}</EmptyState> : (
            <ul className={styles.list}>
              {recentJoiners.map((row) => (
                <li key={row.id}>
                  <button type="button" className={styles.listButton} onClick={() => onOpen(row)}>
                    <span className={styles.personCell}><Avatar name={row.name} size={28} /><span><span className={styles.strong}>{row.name}</span><span className={styles.sub}>{[row.designation, row.department].filter(Boolean).join(" · ")}</span></span></span>
                    <span className={cx(ui.muted, ui.nowrap)}>{formatDate(row.joining_date, locale)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Organisation                                                        */
/* ------------------------------------------------------------------ */

export function Organisation({ data, canSeeGroup, onOpen, people }: { data: PeoplePayload | undefined; canSeeGroup: boolean; onOpen: (row: PersonRow) => void; people: PersonRow[] }) {
  const { t } = useTranslation();
  const [view, setView] = useState<"reporting" | "companies" | "locations">("reporting");
  return (
    <div className={cx(styles.stack, ui.fit)}>
      <OverflowTabs aria-label={t(NS, "views_aria")}>
        {([["reporting", Network], ["companies", Layers], ["locations", MapPin]] as const).map(([id, Icon]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} title={t(NS, `view_${id}`)} onClick={() => setView(id)}><Icon aria-hidden="true" size={16} /><span className={overflowTabLabelClass}>{t(NS, `view_${id}`)}</span></button>
        ))}
      </OverflowTabs>
      {view === "reporting" && <ReportingTree onOpen={(id) => { const row = people.find((person) => person.id === id); if (row) onOpen(row); }} />}
      {view === "companies" && (canSeeGroup ? <GroupStructurePanel /> : <Panel title={t(NS, "view_companies")}><EmptyState title={t(NS, "group_disabled_title")}>{t(NS, "group_disabled_body")}</EmptyState></Panel>)}
      {view === "locations" && <LocationsTable rows={data?.locations ?? null} />}
    </div>
  );
}

function ReportingTree({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const chart = useOrgChart();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const count = useMemo(() => {
    const walk = (nodes: OrgNode[]): number => nodes.reduce((sum, node) => sum + 1 + walk(node.children ?? []), 0);
    return walk(chart.data ?? []);
  }, [chart.data]);

  const matches = (node: OrgNode): boolean => {
    const text = `${node.firstName} ${node.lastName} ${node.employeeCode} ${node.designation} ${node.department}`.toLowerCase();
    return text.includes(query.toLowerCase()) || (node.children ?? []).some(matches);
  };
  const toggle = (id: string) => setCollapsed((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const renderNode = (node: OrgNode, depth: number): ReactNode => {
    if (query && !matches(node)) return null;
    const children = node.children ?? [];
    const open = query ? true : !collapsed.has(node.id);
    const name = `${node.firstName} ${node.lastName}`.trim();
    return (
      <li key={node.id} role="treeitem" aria-selected={false} aria-expanded={children.length ? open : undefined} aria-level={depth + 1} className={styles.treeItem}>
        <div className={`${styles.treeRow} ${own.indent}`} style={{ '--ic-1': `${depth * TREE_INDENT_PX}px` }}>
          {children.length ? (
            <button type="button" className={styles.treeToggle} aria-label={t(NS, open ? "collapse_team" : "expand_team", { name })} onClick={() => toggle(node.id)}>
              {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            </button>
          ) : <span className={styles.treeSpacer} aria-hidden="true" />}
          <button type="button" className={styles.treeNode} onClick={() => onOpen(node.id)}>
            <Avatar name={name} size={28} />
            <span><span className={styles.strong}>{name}</span><span className={styles.sub}>{[node.designation, node.department].filter(Boolean).join(" · ")}</span></span>
          </button>
          {children.length > 0 && <span className={styles.treeCount}>{t(NS, "direct_reports", { count: children.length })}</span>}
        </div>
        {children.length > 0 && open && <ul role="group" className={styles.tree}>{children.map((child) => renderNode(child, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <Panel fill title={t(NS, "view_reporting")} subtitle={chart.data ? t(NS, "active_employees", { count }) : undefined} actions={
      <div className={`${ui.searchBox} ${own.search}`}><Search aria-hidden="true" /><Input type="search" aria-label={t(NS, "find_person_aria")} placeholder={t(NS, "find_person")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    } flush>
      {chart.error ? <div className={own.dynPadding} ><ErrorState message={apiMessage(t, chart.error)} onRetry={() => void chart.mutate()} /></div>
        : chart.isLoading ? <SkeletonRows rows={6} columns={2} />
        : (chart.data ?? []).length === 0 ? <EmptyState icon={Network} title={t(NS, "tree_empty_title")}>{t(NS, "tree_empty_body")}</EmptyState>
        : <ul role="tree" aria-label={t(NS, "view_reporting")} className={styles.tree}>{chart.data!.map((node) => renderNode(node, 0))}</ul>}
    </Panel>
  );
}

function LocationsTable({ rows }: { rows: LocationRow[] | null }) {
  const { t } = useTranslation();
  if (rows === null) return <Panel title={t(NS, "view_locations")}><ErrorState message={t(NS, "locations_failed")} /></Panel>;
  return (
    <Panel fill title={t(NS, "locations_title")} subtitle={t(NS, "recorded_count", { count: rows.length })} flush>
      {rows.length === 0 ? <EmptyState icon={MapPin} title={t(NS, "locations_empty_title")}>{t(NS, "locations_empty_body")}</EmptyState> : (
        <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead><tr><th>{t(NS, "col_code")}</th><th>{t(NS, "col_name")}</th><th>{t(NS, "col_city")}</th><th>{t(NS, "col_state")}</th><th>{t(NS, "col_type")}</th><th className={ui.numeric}>{t(NS, "col_headcount")}</th></tr></thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.id}><td className={ui.mono}>{row.code}</td><td>{row.name}</td><td>{row.city ?? <NotAvailable />}</td><td>{row.state ?? <NotAvailable />}</td><td>{row.establishment_type ? humanise(row.establishment_type) : t("common.not_available", "Not available")}</td><td className={ui.numeric}>{row.headcount}</td></tr>
              ))}
            </tbody>
          </table>
        </div>{pager}</>)}</PagedRows>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Positions                                                           */
/* ------------------------------------------------------------------ */

const POSITION_TONE: Record<string, Tone> = { filled: "success", vacant: "warning", frozen: "neutral" };

export function Positions() {
  const { t, locale } = useTranslation();
  const positions = usePositions();
  const sanctioned = useSanctionedStrength();
  const [filter, setFilter] = useState("");
  const rows = (positions.data ?? []).filter((row) => !filter || row.vacancy === filter);
  return (
    <div className={cx(styles.stack, ui.fit)}>
      <Panel fill title={t(NS, "positions_title")} subtitle={positions.data ? t(NS, "positions_subtitle", { count: positions.data.length, vacant: positions.data.filter((row) => row.vacancy === "vacant").length }) : undefined}
        actions={<Select aria-label={t(NS, "filter_positions")} value={filter} onChange={(event) => setFilter(event.target.value)} className={own.filter}><option value="">{t(NS, "all_positions")}</option><option value="filled">{codeLabel(t, "filled")}</option><option value="vacant">{codeLabel(t, "vacant")}</option></Select>} flush>
        {positions.error ? <div className={own.dynPadding} ><ErrorState message={apiMessage(t, positions.error)} onRetry={() => void positions.mutate()} /></div>
          : positions.isLoading ? <SkeletonRows rows={5} columns={6} />
          : rows.length === 0 ? <EmptyState icon={Layers} title={t(NS, positions.data?.length ? "positions_no_match" : "positions_empty_title")}>{t(NS, "positions_empty_body")}</EmptyState>
          : (
            <PagedRows<PositionRow> rows={rows}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead><tr><th>{t(NS, "col_code")}</th><th>{t(NS, "col_title")}</th><th>{t(NS, "col_department")}</th><th>{t(NS, "col_location")}</th><th>{t(NS, "col_incumbent")}</th><th>{t(NS, "col_status")}</th></tr></thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.id}>
                      <td className={ui.mono}>{row.code}</td><td>{row.title}</td><td>{row.department}</td><td>{row.location}</td>
                      <td>{row.incumbent_name ?? <span className={ui.muted}>{codeLabel(t, "vacant")}</span>}</td>
                      <td><Badge tone={POSITION_TONE[row.vacancy] ?? "neutral"}>{codeLabel(t, row.vacancy)}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>{pager}</>)}</PagedRows>
          )}
      </Panel>
      <Panel fill title={t(NS, "sanctioned_title")} subtitle={t(NS, "sanctioned_subtitle")} flush>
        {sanctioned.error ? <div className={own.dynPadding} ><ErrorState message={apiMessage(t, sanctioned.error)} onRetry={() => void sanctioned.mutate()} /></div>
          : sanctioned.isLoading ? <SkeletonRows rows={3} columns={5} />
          : (sanctioned.data ?? []).length === 0 ? <EmptyState icon={Users} title={t(NS, "sanctioned_empty_title")}>{t(NS, "sanctioned_empty_body")}</EmptyState>
          : (
            <PagedRows<SanctionedRow> rows={(sanctioned.data ?? [])}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
              <table className={ui.table}>
                <thead><tr><th>{t(NS, "col_line")}</th><th>{t(NS, "col_department")}</th><th>{t(NS, "col_designation")}</th><th className={ui.numeric}>{t(NS, "col_sanctioned")}</th><th className={ui.numeric}>{t(NS, "col_filled")}</th><th>{t(NS, "col_status")}</th></tr></thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr key={row.id}>
                      <td className={ui.mono}>{row.record_code}</td>
                      <td>{row.organisation || <NotAvailable />}</td>
                      <td>{row.designation || <NotAvailable />}</td>
                      <td className={ui.numeric}>{row.sanctioned.toLocaleString(locale)}</td>
                      <td className={ui.numeric}>{row.filled.toLocaleString(locale)}</td>
                      <td><Badge tone={row.status === "over_plan" ? "danger" : row.status === "at_limit" ? "warning" : "success"}>{codeLabel(t, row.status)}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>{pager}</>)}</PagedRows>
          )}
      </Panel>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

const DOCUMENT_TONE: Record<string, Tone> = { verified: "success", pending_verification: "info", rejected: "danger", expired: "danger", replaced: "neutral" };

export function Documents({ onOpenEmployee }: { onOpenEmployee: (code: string) => void }) {
  const { t } = useTranslation();
  const documents = useDocuments();
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const rows = (documents.data ?? []).filter((row) => (!status || row.status === status)
    && (!query || `${row.title} ${row.employee_name ?? ""} ${row.employee_code ?? ""} ${row.document_type}`.toLowerCase().includes(query.toLowerCase())));
  return (
    <Panel fill title={t(NS, "vault_title")} subtitle={documents.data ? t(NS, "documents_count", { count: documents.data.length }) : undefined} actions={
      <div className={styles.filters}>
        <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t(NS, "search_documents")} placeholder={t(NS, "search_documents_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <Select aria-label={t(NS, "document_status")} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t(NS, "all_statuses")}</option>
          {Object.keys(DOCUMENT_TONE).map((value) => <option key={value} value={value}>{codeLabel(t, value)}</option>)}
        </Select>
      </div>
    } flush>
      <DocumentsTable rows={rows} loading={documents.isLoading} error={documents.error ? apiMessage(t, documents.error) : null} onRetry={() => void documents.mutate()} total={documents.data?.length ?? 0} onOpenEmployee={onOpenEmployee} />
    </Panel>
  );
}

export function DocumentsTable({ rows, loading, error, onRetry, total, onOpenEmployee, onOpenDocument, showEmployee = true }: {
  rows: DocumentRow[]; loading: boolean; error: string | null; onRetry: () => void; total: number; onOpenEmployee?: (code: string) => void;
  /** Makes each row open its document (the employee profile opens it in the document library). */
  onOpenDocument?: (row: DocumentRow) => void;
  showEmployee?: boolean;
}) {
  const { t, locale } = useTranslation();
  if (error) return <div className={own.dynPadding} ><ErrorState message={error} onRetry={onRetry} /></div>;
  if (loading) return <SkeletonRows rows={4} columns={5} />;
  if (rows.length === 0) return <EmptyState icon={FileText} title={t(NS, total ? "documents_no_match" : "documents_empty_title")}>{t(NS, "documents_empty_body")}</EmptyState>;
  return (
    <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
      <table className={ui.table}>
        <thead><tr><th>{t(NS, "col_document")}</th>{showEmployee && <th>{t(NS, "col_employee")}</th>}<th>{t(NS, "col_type")}</th><th>{t(NS, "col_expires")}</th><th>{t(NS, "col_status")}</th></tr></thead>
        <tbody>
          {pageRows.map((row) => (
            <tr key={row.id}>
              <td><span className={styles.strong}>{row.title}</span><span className={styles.sub}>{row.code}</span></td>
              {showEmployee && <td>{row.employee_code && onOpenEmployee ? <button type="button" className={styles.linkButton} onClick={() => onOpenEmployee(row.employee_code!)}>{row.employee_name ?? row.employee_code}</button> : row.employee_name ?? t("common.not_available", "Not available")}</td>}
              <td>{humanise(row.document_type)}</td>
              <td className={ui.nowrap}>{formatDate(row.expires_on, locale) || <NotAvailable />}</td>
              <td><Badge tone={DOCUMENT_TONE[row.status] ?? "neutral"}>{codeLabel(t, row.status)}</Badge>{row.rejection_reason && <span className={styles.sub}>{row.rejection_reason}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>{pager}</>)}</PagedRows>
  );
}

/* ------------------------------------------------------------------ */
/* Audit                                                               */
/* ------------------------------------------------------------------ */

export function Audit({ rows, onOpenEmployee }: { rows: AuditRow[] | null; onOpenEmployee: (id: string) => void }) {
  const { t, locale } = useTranslation();
  const [query, setQuery] = useState("");
  if (rows === null) return <Panel title={t(NS, "audit_title")}><ErrorState message={t(NS, "audit_failed")} /></Panel>;
  const filtered = rows.filter((row) => !query || `${row.action} ${row.entity_type} ${row.reason ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <Panel fill title={t(NS, "audit_title")} subtitle={t(NS, "audit_subtitle", { count: AUDIT_LIMIT })} actions={
      <div className={`${ui.searchBox} ${own.search}`}><Search aria-hidden="true" /><Input type="search" aria-label={t(NS, "audit_search")} placeholder={t(NS, "audit_search_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    } flush>
      {filtered.length === 0 ? <EmptyState icon={History} title={t(NS, rows.length ? "audit_no_match" : "audit_empty_title")}>{t(NS, "audit_empty_body")}</EmptyState> : (
        <PagedRows rows={filtered}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
          <table className={ui.table}>
            <thead><tr><th>{t(NS, "col_when")}</th><th>{t(NS, "col_action")}</th><th>{t(NS, "col_record")}</th><th>{t(NS, "col_reason")}</th></tr></thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.id}>
                  <td className={ui.nowrap}>{formatDateTime(row.created_at, locale)}</td>
                  <td>{humanise(row.action)}</td>
                  <td>{row.entity_type === "employee" && row.entity_id ? <button type="button" className={styles.linkButton} onClick={() => onOpenEmployee(row.entity_id!)}>{t(NS, "record_employee")}</button> : humanise(row.entity_type)}</td>
                  <td className={styles.reason}>{row.reason ?? <NotAvailable />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>{pager}</>)}</PagedRows>
      )}
    </Panel>
  );
}


"use client";

import { useState, type DragEvent } from "react";
import TablePagination from "@/components/Common/TablePagination";
import { ArrowDownAZ, ArrowUpAZ, Download, File, FileImage, FileSpreadsheet, FileText, FolderOpen, LayoutGrid, List, Upload, X } from "lucide-react";
import { Badge, Button, EmptyState, IconButton, ErrorState, SkeletonRows, cx, ui, type Tone } from "@/design/redesign/ui";
import {
  DOC_STATUSES, EMPTY_FILTERS, SORT_KEYS, daysUntil, docStatus, expiryTone,
  type DocStatus, type ExpiryWindow, type SortDirection, type SortKey, type VaultDocument, type VaultFilters,
} from "./vault-model";
import { useVaultText } from "./vault-i18n";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./Documents.module.css";

export type ViewMode = "grid" | "list";
const EXPIRY_WINDOWS: readonly Exclude<ExpiryWindow, "">[] = ["expired", "danger", "warning", "none"];
export const STATUS_TONE: Record<DocStatus, Tone> = { verified: "success", pending: "warning", rejected: "danger", expired: "danger", replaced: "neutral" };

function kind(mime: string | null) {
  if (mime?.startsWith("image/")) return { Icon: FileImage, hue: styles.hue2 };
  if (mime?.includes("spreadsheet")) return { Icon: FileSpreadsheet, hue: styles.hue3 };
  if (mime === "application/pdf") return { Icon: FileText, hue: styles.hue5 };
  if (mime?.includes("word") || mime === "text/plain") return { Icon: FileText, hue: styles.hue1 };
  return { Icon: File, hue: styles.hue6 };
}

export function KindIcon({ mime, size = 20, className }: { mime: string | null; size?: number; className?: string }) {
  const { Icon, hue } = kind(mime);
  return <span className={cx(className, hue)}><Icon size={size} aria-hidden="true" /></span>;
}

/** Expiry countdown pill: ≤15 days danger, ≤30 days warning. */
export function ExpiryPill({ expiresOn, today }: { expiresOn: string | null; today: string }) {
  const { tx } = useVaultText();
  const days = daysUntil(expiresOn, today);
  const tone = expiryTone(days);
  if (days === null || tone === "none") return null;
  const label = tone === "expired" ? tx("pill_expired", { count: -days }) : tx("pill_days", { count: days });
  return <span className={cx(styles.pill, tone === "expired" || tone === "danger" ? styles.pillDanger : tone === "warning" ? styles.pillWarning : styles.pillOk)}>{label}</span>;
}

/** Page sizes for the document grid and list (the shared pager keeps the chosen size while filtering). */
const PAGE_SIZE_OPTIONS = [24, 48, 96];
const PAGE_SIZE_DEFAULT = PAGE_SIZE_OPTIONS[0];

export default function VaultBrowser(props: {
  documents: VaultDocument[]; loading: boolean; error: string | null; onRetry: () => void; truncated: boolean; today: string;
  types: ReadonlyArray<{ id: string; name: string }>; classifications: ReadonlyArray<string>;
  filters: VaultFilters; onFilters: (filters: VaultFilters) => void;
  sort: { key: SortKey; direction: SortDirection }; onSort: (sort: { key: SortKey; direction: SortDirection }) => void;
  view: ViewMode; onView: (view: ViewMode) => void;
  selected: ReadonlySet<string>; onSelected: (selected: Set<string>) => void;
  activeId: string | null; onOpen: (document: VaultDocument) => void;
  showPerson: boolean; dropEmployee: string | null; onDropFile: (employeeId: string, file: File) => void;
  canUpload: boolean; onUpload: () => void; onBulkDownload: () => void;
}) {
  const { tx, txOr, date, number } = useVaultText();
  const { documents: allDocuments, filters, onFilters, selected, onSelected, today } = props;
  const [dragging, setDragging] = useState(false);
  // Paged rendering: never put the whole result set in the DOM. Page resets when the result set changes.
  const [pageSize, setPageSize] = useState(PAGE_SIZE_DEFAULT);
  const [page, setPage] = useState(1);
  const [pagedFor, setPagedFor] = useState(allDocuments);
  if (pagedFor !== allDocuments) { setPagedFor(allDocuments); setPage(1); }
  const pageCount = Math.max(1, Math.ceil(allDocuments.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const documents = allDocuments.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const filtering = JSON.stringify(filters) !== JSON.stringify(EMPTY_FILTERS);
  const set = (patch: Partial<VaultFilters>) => onFilters({ ...filters, ...patch });
  const selectable = allDocuments.filter((document) => document.hasFile);
  const allSelected = selectable.length > 0 && selectable.every((document) => selected.has(document.id));
  const toggle = (id: string) => { const next = new Set(selected); if (next.has(id)) next.delete(id); else next.add(id); onSelected(next); };
  const typeLabel = (id: string) => props.types.find((entry) => entry.id === id)?.name ?? id;

  const drop = props.dropEmployee ? {
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } },
    onDragLeave: () => setDragging(false),
    onDrop: (event: DragEvent) => { event.preventDefault(); setDragging(false); const file = event.dataTransfer.files?.[0]; if (file && props.dropEmployee) props.onDropFile(props.dropEmployee, file); },
  } : {};

  const statusBadge = (document: VaultDocument) => { const status = docStatus(document, today); return <Badge tone={STATUS_TONE[status]} dot>{tx(`status_${status}`)}</Badge>; };
  const check = (document: VaultDocument) => (
    <input type="checkbox" className={styles.check} checked={selected.has(document.id)} disabled={!document.hasFile} onChange={() => toggle(document.id)}
      aria-label={tx("select_document", { title: document.title })} />
  );

  function body() {
    if (props.error) return <div className={styles.pad}><ErrorState message={props.error} onRetry={props.onRetry} /></div>;
    if (props.loading) return <div className={styles.pad}><SkeletonRows rows={6} columns={4} /></div>;
    if (allDocuments.length === 0) {
      return (
        <EmptyState icon={FolderOpen} title={tx(filtering ? "empty_filtered_title" : "empty_title")}
          action={filtering ? <Button onClick={() => onFilters(EMPTY_FILTERS)}>{tx("clear_filters")}</Button> : props.canUpload ? <Button variant="primary" icon={Upload} onClick={props.onUpload}>{tx("upload")}</Button> : undefined}>
          {tx(filtering ? "empty_filtered_hint" : props.dropEmployee ? "empty_drop_hint" : "empty_hint")}
        </EmptyState>
      );
    }
    if (props.view === "grid") {
      return (
        <ul className={styles.cards} aria-label={tx("documents_label")}>
          {documents.map((document) => (
            <li key={document.id} className={cx(styles.card, props.activeId === document.id && styles.cardActive)}>
              <div className={styles.cardTop}>
                <KindIcon mime={document.mime} size={22} className={styles.thumb} />
                {check(document)}
              </div>
              <button type="button" className={styles.cardOpen} onClick={() => props.onOpen(document)} aria-pressed={props.activeId === document.id} title={document.title}>
                <span className={styles.cardTitle}>{document.title}</span>
                <span className={styles.cardMeta} title={document.type}>{document.type}</span>
                {props.showPerson && <span className={styles.cardMeta} title={document.employeeName}>{document.employeeName}</span>}
                <span className={styles.cardMeta}>{tx("issued_expires", { issued: date(document.issuedOn), expires: date(document.expiresOn) })}</span>
              </button>
              <div className={styles.cardFoot}>{statusBadge(document)}<ExpiryPill expiresOn={document.expiresOn} today={today} /></div>
            </li>
          ))}
        </ul>
      );
    }
    return (
      <div className={cx(ui.tableWrap, styles.tableFill)}>
        <table className={ui.table}>
          <thead>
            <tr>
              <th scope="col" className={styles.checkCell}><input type="checkbox" className={styles.check} checked={allSelected} disabled={selectable.length === 0} onChange={() => onSelected(allSelected ? new Set() : new Set(selectable.map((document) => document.id)))} aria-label={tx("select_all")} /></th>
              <th scope="col">{tx("col_document")}</th>{props.showPerson && <th scope="col">{tx("col_person")}</th>}
              <th scope="col">{tx("col_type")}</th><th scope="col">{tx("col_issued")}</th><th scope="col">{tx("col_expiry")}</th><th scope="col">{tx("col_status")}</th>
            </tr>
          </thead>
          <tbody>
            {documents.map((document) => (
              <tr key={document.id} className={cx(props.activeId === document.id && styles.rowActive)}>
                <td className={styles.checkCell}>{check(document)}</td>
                <td>
                  <button type="button" className={styles.rowTitle} onClick={() => props.onOpen(document)} aria-pressed={props.activeId === document.id}>
                    <KindIcon mime={document.mime} size={16} className={styles.rowKind} />
                    <span className={styles.rowText}><span className={styles.rowName} title={document.title}>{document.title}</span><span className={styles.rowSub}>{document.fileName ?? document.code ?? tx(document.hasFile ? "generated_copy" : "no_file")}</span></span>
                  </button>
                </td>
                {props.showPerson && <td><span className={styles.rowName}>{document.employeeName}</span><span className={styles.rowSub}>{document.employeeCode}</span></td>}
                <td>{document.type}</td>
                <td className={ui.nowrap}>{date(document.issuedOn)}</td>
                <td className={ui.nowrap}><span className={styles.rowName}>{date(document.expiresOn)}</span><ExpiryPill expiresOn={document.expiresOn} today={today} /></td>
                <td>{statusBadge(document)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className={cx(styles.browser, dragging && styles.browserDrop)} aria-label={tx("documents_label")} {...drop}>
      <div className={styles.filters} role="search">
        <FilledField compact type="search" id="vault-search" className={styles.filterSearch} label={tx("search_documents")} value={filters.search} onChange={(event) => set({ search: event.target.value })} />
        <FilledField as="select" compact id="vault-type" className={styles.filterSelect} label={tx("filter_type")} value={filters.typeId} onChange={(event) => set({ typeId: event.target.value })}>
          <option value="">{tx("all_types")}</option>
          {props.types.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </FilledField>
        <FilledField as="select" compact id="vault-classification" className={styles.filterSelect} label={tx("filter_classification")} value={filters.classification} onChange={(event) => set({ classification: event.target.value })}>
          <option value="">{tx("all_classifications")}</option>
          {props.classifications.map((entry) => <option key={entry} value={entry}>{txOr(`classification_${entry}`, entry)}</option>)}
        </FilledField>
        <FilledField as="select" compact id="vault-status" className={styles.filterSelect} label={tx("filter_status")} value={filters.status} onChange={(event) => set({ status: event.target.value as DocStatus | "" })}>
          <option value="">{tx("all_statuses")}</option>
          {DOC_STATUSES.map((entry) => <option key={entry} value={entry}>{tx(`status_${entry}`)}</option>)}
        </FilledField>
        <FilledField as="select" compact id="vault-expiry" className={styles.filterSelect} label={tx("filter_expiry")} value={filters.expiry} onChange={(event) => set({ expiry: event.target.value as ExpiryWindow })}>
          <option value="">{tx("all_expiry")}</option>
          {EXPIRY_WINDOWS.map((entry) => <option key={entry} value={entry}>{tx(`expiry_${entry}`)}</option>)}
        </FilledField>
        <div className={styles.sortGroup}>
          <FilledField as="select" compact id="vault-sort" label={tx("sort_by")} value={props.sort.key} onChange={(event) => props.onSort({ ...props.sort, key: event.target.value as SortKey })}>
            {SORT_KEYS.map((entry) => <option key={entry} value={entry}>{tx(`sort_${entry}`)}</option>)}
          </FilledField>
          <IconButton icon={props.sort.direction === "asc" ? ArrowDownAZ : ArrowUpAZ} label={tx(props.sort.direction === "asc" ? "sort_asc" : "sort_desc")} onClick={() => props.onSort({ ...props.sort, direction: props.sort.direction === "asc" ? "desc" : "asc" })} />
        </div>
        <div className={ui.pills} role="group" aria-label={tx("view_label")}>
          <button type="button" className={ui.pill} aria-pressed={props.view === "grid"} onClick={() => props.onView("grid")}><LayoutGrid aria-hidden="true" />{tx("view_grid")}</button>
          <button type="button" className={ui.pill} aria-pressed={props.view === "list"} onClick={() => props.onView("list")}><List aria-hidden="true" />{tx("view_list")}</button>
        </div>
      </div>
      {filtering && (
        <div className={styles.chips}>
          {filters.search && <span className={styles.chip}>{filters.search}</span>}
          {filters.typeId && <span className={styles.chip}>{typeLabel(filters.typeId)}</span>}
          {filters.classification && <span className={styles.chip}>{txOr(`classification_${filters.classification}`, filters.classification)}</span>}
          {filters.status && <span className={styles.chip}>{tx(`status_${filters.status}`)}</span>}
          {filters.expiry && <span className={styles.chip}>{tx(`expiry_${filters.expiry}`)}</span>}
          <Button size="sm" variant="ghost" icon={X} onClick={() => onFilters(EMPTY_FILTERS)}>{tx("clear_filters")}</Button>
        </div>
      )}
      <div className={styles.selectionBar} aria-live="polite">
        <span>{tx("showing", { count: allDocuments.length })}</span>
        {selected.size > 0 && (
          <>
            <span className={styles.selectionCount}>{tx("selected_count", { count: selected.size })}</span>
            <Button size="sm" icon={Download} onClick={props.onBulkDownload}>{tx("download_selected", { count: selected.size })}</Button>
            <Button size="sm" variant="ghost" onClick={() => onSelected(new Set())}>{tx("clear_selection")}</Button>
          </>
        )}
        {props.view === "grid" && selectable.length > 0 && selected.size === 0 && (
          <Button size="sm" variant="ghost" onClick={() => onSelected(new Set(selectable.map((document) => document.id)))}>{tx("select_all_count", { count: number(selectable.length) })}</Button>
        )}
      </div>
      <div className={styles.browserBody}>
        {body()}
        {!props.loading && !props.error && allDocuments.length > PAGE_SIZE_OPTIONS[0] && (
          <TablePagination currentPage={currentPage} totalItems={allDocuments.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} pageSizeOptions={PAGE_SIZE_OPTIONS} />
        )}
        {props.truncated && <p className={styles.truncated}>{tx("truncated")}</p>}
      </div>
    </section>
  );
}

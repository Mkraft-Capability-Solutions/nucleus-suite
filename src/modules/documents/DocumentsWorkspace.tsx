"use client";

import { useMemo, useState } from "react";
import { Folder, Upload, Users } from "lucide-react";
import { Button, ConfirmDialog, ErrorState, PageHeader, Scope, Textarea, cx, ui } from "@/design/redesign/ui";
import { useHRMS } from "@/context/HRMSContext";
import { deleteDocument, useDocuments, useTree, type LibraryDocument } from "./data";
import {
  EMPTY_FILTERS, buildExplorer, classifications, departmentLabel, filterDocuments, findPerson, inScope, pruneSelection, sortDocuments, todayIso, vaultStats,
  type SortDirection, type SortKey, type VaultFilters, type VaultScope,
} from "./vault-model";
import { downloadFiles, useDepartmentNames } from "./vault-api";
import { useVaultText } from "./vault-i18n";
import UploadDrawer from "./UploadDrawer";
import StorageMeter from "./StorageMeter";
import PeopleVault from "./PeopleVault";
import VaultStats from "./VaultStats";
import VaultExplorer from "./VaultExplorer";
import VaultBrowser, { type ViewMode } from "./VaultBrowser";
import VaultDetail from "./VaultDetail";
import VaultOverview from "./VaultOverview";
import styles from "./Documents.module.css";
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * The document vault: live stats, a company → department → person explorer, a filterable grid/list
 * of documents and an inline preview pane. Every figure is derived from GET /api/v1/documents/library
 * (what the caller may open); the folder structure and rights come from /library/tree; department
 * names from /organization/tree. What a person may do is decided by the server (the tree's `reach`).
 */

const VIEW_KEY = "nucleus_documents_view";
const ALL: Record<string, never> = {};
type Toast = (title: string, message: string, type: "success" | "error" | "info") => void;

/** `initialEmployee` starts in that person's folder and `initialDocument` opens that document (used by DocumentsModal). */
export default function DocumentsWorkspace({ organisation, initialEmployee, initialDocument }: { organisation?: string; initialEmployee?: string; initialDocument?: string }) {
  const { tx } = useVaultText();
  const { showToast } = useHRMS() as { showToast: Toast };
  const tree = useTree();
  const library = useDocuments(ALL);
  const names = useDepartmentNames();
  const today = todayIso();

  const [section, setSection] = useState<"library" | "people">("library");
  const [scope, setScope] = useState<VaultScope>(() => (initialEmployee ? { employee: initialEmployee } : {}));
  const [filters, setFilters] = useState<VaultFilters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({ key: "uploaded", direction: "desc" });
  const [view, setViewState] = useState<ViewMode>(() => { try { return typeof window !== "undefined" && localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"; } catch { return "grid"; } });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeId, setActiveId] = useState<string | null>(initialDocument ?? null);
  const [upload, setUpload] = useState<{ employeeId: string | null; file: File | null } | null>(null);
  const [removing, setRemoving] = useState<LibraryDocument | null>(null);
  const [reason, setReason] = useState("");

  const setView = (next: ViewMode) => { setViewState(next); try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage blocked: the choice lasts for this visit */ } };
  const data = tree.data;
  const documents = useMemo(() => library.data?.documents ?? [], [library.data]);
  const selfOnly = data?.reach.read === "self";
  const me = data?.me ?? null;
  const effectiveScope: VaultScope = useMemo(() => (selfOnly && me ? { employee: me } : scope), [selfOnly, me, scope]);
  const explorer = useMemo(() => (data && library.data ? buildExplorer(data, documents, names, today) : null), [data, library.data, documents, names, today]);
  const scoped = useMemo(() => documents.filter((document) => inScope(document, effectiveScope)), [documents, effectiveScope]);
  const visible = useMemo(() => sortDocuments(filterDocuments(documents, effectiveScope, filters, today), sort.key, sort.direction), [documents, effectiveScope, filters, today, sort]);
  const stats = library.data ? vaultStats(scoped, today) : null;
  const active = documents.find((document) => document.id === activeId) ?? null;
  const visibleSelection = pruneSelection(selected, visible);

  const canUpload = data?.reach.write === "all" || (data?.reach.write === "self" && Boolean(data.me));
  const canVerify = data?.reach.write === "all";
  const place = explorer ? findPerson(explorer, effectiveScope.employee) : null;
  const company = explorer?.companies.find((entry) => entry.id === effectiveScope.company);
  const department = company?.departments.find((entry) => entry.raw === effectiveScope.department);
  const scopeLabel = selfOnly ? tx("my_documents") : place?.person.name ?? department?.name ?? company?.name ?? tx("all_companies");
  const dropEmployee = canUpload ? (selfOnly ? data?.me ?? null : effectiveScope.employee ?? null) : null;

  const notify = (tone: "success" | "error" | "info", title: string, message: string) => showToast(title, message, tone);
  const refresh = () => { void library.mutate(); void tree.mutate(); };
  const chooseScope = (next: VaultScope) => { setScope(next); setSelected(new Set()); setActiveId(null); };
  const openUpload = (employeeId: string | null, file: File | null = null) => setUpload({ employeeId: employeeId ?? dropEmployee, file });

  async function confirmDelete() {
    const target = removing;
    if (!target) return;
    setRemoving(null);
    try {
      await deleteDocument(target.id, reason);
      notify("success", tx("deleted_toast"), target.title);
      if (activeId === target.id) setActiveId(null);
      void library.mutate();
    } catch (error) {
      notify("error", tx("delete_failed"), userErrorMessage(error));
    }
    setReason("");
  }

  function bulkDownload() {
    const ids = [...visibleSelection];
    downloadFiles(ids);
    notify("info", tx("download_started"), tx("download_started_count", { count: ids.length }));
  }

  const loadError = tree.error ?? library.error;
  const detail = active ? (
    <VaultDetail key={active.id} document={active} today={today} canVerify={canVerify}
      departmentName={departmentLabel(active.department, names).name}
      onClose={() => setActiveId(null)} onDelete={active.canDelete ? () => setRemoving(active) : undefined}
      onChanged={() => void library.mutate()} notify={notify} />
  ) : null;

  const description = selfOnly ? "Your documents: add your own, open or download any of them." : "Every employee document, filed by company, department and person.";
  const uploadButton = canUploadHere && section === "library" ? <Button icon={Upload} variant="primary" onClick={() => setUploading(true)}>Upload</Button> : undefined;

  return (
    <Scope module="documents" className={ui.fit}>
      <div className={cx(ui.page, ui.fit, styles.vaultPage)}>
        <PageHeader eyebrow={organisation || tx("eyebrow")} title={tx("title")} description={tx(selfOnly ? "description_self" : "description_all")}
          actions={canUpload && section === "library" ? <Button icon={Upload} variant="primary" onClick={() => openUpload(null)}>{tx("upload")}</Button> : undefined} />

        <div className={ui.pills} role="group" aria-label={tx("section_label")}>
          <button type="button" className={ui.pill} aria-pressed={section === "library"} onClick={() => setSection("library")}><Folder aria-hidden="true" />{tx("section_library")}</button>
          <button type="button" className={ui.pill} aria-pressed={section === "people"} onClick={() => setSection("people")}><Users aria-hidden="true" />{tx("section_people")}</button>
        </div>

        {section === "people" ? <PeopleVault /> : loadError ? <ErrorState message={userErrorMessage(loadError)} onRetry={refresh} /> : (
          <>
            <StorageMeter employeeId={effectiveScope.employee ?? data?.me ?? null} />
            <VaultStats stats={stats} people={explorer ? (place ? 1 : department?.people ?? company?.people ?? explorer.total.people) : null} loading={!stats}
              onFilter={(patch) => setFilters({ ...filters, ...patch })} />
            <div className={cx(styles.vault, selfOnly && styles.vaultSelf, active && styles.vaultWithDetail)}>
              {!selfOnly && (
                <VaultExplorer explorer={explorer} scope={effectiveScope} scopeLabel={scopeLabel} onScope={chooseScope}
                  canDrop={data?.reach.write === "all"} onDropFile={(employeeId, file) => openUpload(employeeId, file)} />
              )}
              <div className={styles.main}>
                {detail && <div className={styles.detailInline}>{detail}</div>}
                {!active && <VaultOverview className={styles.overviewInline} documents={scoped} explorer={explorer} today={today} onOpen={(document) => setActiveId(document.id)} onScope={chooseScope} />}
                <VaultBrowser documents={visible} loading={!library.data || !data} error={null} onRetry={refresh} truncated={Boolean(library.data?.truncated)} today={today}
                  types={data?.types ?? []} classifications={classifications(documents)} filters={filters} onFilters={(next) => { setFilters(next); setSelected(new Set()); }}
                  sort={sort} onSort={setSort} view={view} onView={setView} selected={visibleSelection} onSelected={setSelected}
                  activeId={activeId} onOpen={(document) => setActiveId(document.id)} showPerson={!effectiveScope.employee}
                  dropEmployee={dropEmployee} onDropFile={(employeeId, file) => openUpload(employeeId, file)}
                  canUpload={canUpload} onUpload={() => openUpload(null)} onBulkDownload={bulkDownload} />
              </div>
              <div className={styles.side}>
                {detail ?? <VaultOverview documents={scoped} explorer={explorer} today={today} onOpen={(document) => setActiveId(document.id)} onScope={chooseScope} />}
              </div>
            </div>
          </>
        )}
      </div>

      {upload && data && (
        <UploadDrawer tree={data} defaultEmployee={upload.employeeId} initialFile={upload.file}
          onClose={() => setUpload(null)}
          onUploaded={(title, verification, employeeId) => {
            setUpload(null);
            notify("success", tx(verification === "pending" ? "uploaded_pending_toast" : "uploaded_toast"), title);
            if (!selfOnly) { const owner = explorer ? findPerson(explorer, employeeId) : null; setScope(owner ? { company: owner.company.id, department: owner.department.raw, employee: employeeId } : { employee: employeeId }); }
            refresh();
          }}
          onFailed={(message) => notify("error", tx("upload_failed"), message)} />
      )}
      <ConfirmDialog open={Boolean(removing)} title={tx("delete_title")} confirmLabel={tx("delete")} cancelLabel={tx("cancel")} tone="danger" onCancel={() => { setRemoving(null); setReason(""); }} onConfirm={() => void confirmDelete()}>
        <p className={styles.confirmText}>{tx("delete_body", { title: removing?.title ?? "", name: removing?.employeeName ?? "" })}</p>
        <Textarea label={tx("delete_reason")} id="delete-reason" rows={2} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder={tx("delete_reason_hint")} />
      </ConfirmDialog>
    </Scope>
  );
}

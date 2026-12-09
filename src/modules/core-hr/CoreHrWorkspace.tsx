"use client";

import { useCallback, useMemo, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { useSWRConfig } from "swr";
import { Download, FileText, History, LayoutDashboard, Layers, Network, TriangleAlert, Upload, UserPlus, Users } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/context/I18nContext";
import { useHRMS } from "@/context/HRMSContext";
import { getWorkbookRowsForModule, recordCellValueOrNull } from "@/lib/demo-workbook-adapter.mjs";
import { downloadCSV } from "@/utils/exportUtils";
import BulkOnboardingModal from "@/components/Workspace/BulkOnboardingModal";
import { Button, MenuButton, PageHeader, Scope, cx, ui } from "@/design/redesign/ui";
import { OverflowMore, overflowTabsClass } from "@/components/Common/OverflowTabs";
import { apiMessage, CORE_HR_NS, directoryCsv, fullName, usePeople, type DirectoryRow, type DirectoryStatus } from "./data";
import Directory, { type PersonRow } from "./sections/Directory";
import { Audit, Organisation, Overview, Positions } from "./sections/Registers";
import { useEmployeeOpenRequests } from "@/components/Workspace/useComplianceAlerts";
import type { EmployeeOpenRequest } from "@/lib/compliance-alerts";
import EmployeeProfile, { type ProfileSection } from "./profile/EmployeeProfile";
import EmployeeForm from "./form/EmployeeForm";
import Flags from "./sections/Flags";

import styles from './CoreHrWorkspace.module.css';
type SectionId = "overview" | "directory" | "organisation" | "positions" | "flags" | "audit";

const NS = "modules.CoreHr.Workspace";

const SECTIONS: Array<{ id: SectionId; icon: typeof Users }> = [
  { id: "overview", icon: LayoutDashboard },
  { id: "directory", icon: Users },
  { id: "organisation", icon: Network },
  { id: "positions", icon: Layers },
  { id: "flags", icon: TriangleAlert },
  { id: "audit", icon: History },
];

/** Navigation sub-features (navigation.catalog.json) → the section that holds them. */
export function sectionForSubFeature(subFeature: string | null | undefined, tab?: string): SectionId {
  if (tab === "team") return "organisation";
  switch (subFeature) {
    case "legal_entity": case "entities": case "location_master": case "locations": case "orgchart": case "org_chart": case "core_org":
      return "organisation";
    case "position_register": case "positions": case "sanctioned_strength": case "manpower":
      return "positions";
    case "audit":
      return "audit";
    case "employee_flags":
      return "flags";
    case "core_people": case "people_core": case "overview":
      return "overview";
    default:
      return "directory";
  }
}

const EDIT_ROLES = new Set(["SUPER_ADMIN", "ADMIN", "HR_MANAGER"]);
/** Who may change the warning and alert rules (the API checks tenant.manage). */
const RULE_ROLES = new Set(["SUPER_ADMIN", "ADMIN"]);

function toStatus(raw: string | undefined): DirectoryStatus {
  const value = String(raw ?? "").toLowerCase();
  if (["separated", "exited", "relieved"].includes(value)) return "separated";
  if (["archived", "inactive"].includes(value)) return "archived";
  if (value.includes("leave")) return "on_leave";
  return "active";
}

export default function CoreHrWorkspace({ activeSubFeature, tab }: { activeSubFeature?: string | null; tab?: string }) {
  const { user, isEntitled, tenantAccess } = useAuth() as {
    user?: { role?: string }; isEntitled: (key: string) => boolean; tenantAccess?: { tenant?: { name?: string } } | null;
  };
  const { t } = useTranslation();
  const { showToast } = (useHRMS() ?? {}) as { showToast?: (title: string, message: string, type?: string) => void };
  const people = usePeople();
  const { mutate: mutateCache } = useSWRConfig();
  const [section, setSection] = useState<SectionId>(() => sectionForSubFeature(activeSubFeature, tab));
  const [lastSubFeature, setLastSubFeature] = useState(activeSubFeature);
  const [openPersonId, setOpenPersonId] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "edit"; id: string | null } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  // Compliance alerts (banner Review, notification centre) open one employee at the section they concern.
  const [pendingOpen, setPendingOpen] = useState<EmployeeOpenRequest | null>(null);
  const [profileSection, setProfileSection] = useState<ProfileSection | undefined>(undefined);
  useEmployeeOpenRequests(setPendingOpen);

  // Navigating from the menu to another People screen moves to its section.
  if (activeSubFeature !== lastSubFeature) {
    setLastSubFeature(activeSubFeature);
    setSection(sectionForSubFeature(activeSubFeature, tab));
    setOpenPersonId(null);
  }

  const canEdit = EDIT_ROLES.has(String(user?.role ?? "").toUpperCase());
  const showFlags = canEdit && isEntitled("people.records.employee_flags");
  const organisation = tenantAccess?.tenant?.name ?? "";
  const showSample = Boolean(tenantAccess) && isEntitled("administration.sample_data");

  const rows = useMemo<PersonRow[]>(() => {
    const real = (people.data?.directory ?? []).map((row) => ({ ...row, name: fullName(row, t(CORE_HR_NS, "unnamed")) }));
    if (!showSample) return real;
    const codes = new Set(real.map((row) => row.employee_code));
    const sample = (getWorkbookRowsForModule("person_record") as Array<{ source: Record<string, string> }>)
      .filter((record) => record.source["Employee code"] && !codes.has(record.source["Employee code"]))
      .map((record): PersonRow => {
        const [first = "", ...rest] = String(record.source["Full name"] ?? "").split(" ");
        const row: DirectoryRow = {
          id: `sample:${record.source["Employee code"]}`, employee_code: record.source["Employee code"], first_name: first, last_name: rest.join(" "),
          designation: (recordCellValueOrNull(record, "Position") ?? record.source["Designation"] ?? null), department: (recordCellValueOrNull(record, "Department") ?? record.source["Org unit"] ?? null),
          location: (recordCellValueOrNull(record, "Location") ?? record.source["Location"] ?? null), band: record.source["Band"] ?? null, worker_class: record.source["Worker class"] ?? null,
          manager_code: record.source["Manager code"] ?? null, manager_name: record.source["Manager name"] ?? null, joining_date: record.source["Date of joining"] ?? null,
          work_email: null, record_status: record.source["Status"] ?? "", status: toStatus(record.source["Status"]),
        };
        return { ...row, name: String(record.source["Full name"] ?? fullName(row, t(CORE_HR_NS, "unnamed"))), sample: true };
      });
    return [...real, ...sample];
  }, [people.data, showSample, t]);

  // Applied during render once the directory has loaded (same pattern as the sub-feature sync above).
  if (pendingOpen && people.data) {
    setPendingOpen(null);
    if (rows.some((row) => row.id === pendingOpen.employeeId)) {
      setProfileSection(pendingOpen.section === "documents" ? "documents" : pendingOpen.section === "custom_fields" ? "custom" : "visa");
      setOpenPersonId(pendingOpen.employeeId);
    }
  }

  const openPerson = rows.find((row) => row.id === openPersonId) ?? null;
  const open = useCallback((row: PersonRow) => { setProfileSection(undefined); setOpenPersonId(row.id); }, []);
  const openByCode = useCallback((code: string) => { const row = rows.find((item) => item.employee_code === code); if (row) setOpenPersonId(row.id); }, [rows]);
  const openById = useCallback((id: string) => { if (rows.some((row) => row.id === id)) setOpenPersonId(id); }, [rows]);
  const edit = useCallback((row: PersonRow) => setForm({ mode: "edit", id: row.id }), []);

  const add = useCallback(() => setForm({ mode: "create", id: null }), []);

  const activeCount = rows.filter((row) => row.status === "active" && !row.sample).length;
  const counts: Partial<Record<SectionId, number>> = { directory: rows.length };

  function exportAll() {
    const csv = directoryCsv(t, rows.filter((row) => !row.sample));
    downloadCSV(csv.fileName, csv.headers, csv.rows);
  }

  return (
    <Scope module="core-hr" className={ui.fit}>
      <div className={cx(ui.page, ui.fit)}>
        {openPerson ? (
          <EmployeeProfile
            key={`${openPerson.id}:${profileSection ?? "summary"}`}
            person={openPerson}
            initialSection={profileSection}
            organisation={organisation}
            canEdit={canEdit}
            showCareer={isEntitled("people.records.career_history")}
            onBack={() => { setOpenPersonId(null); setProfileSection(undefined); }}
            onEdit={() => edit(openPerson)}
            onOpenManager={openByCode}
          />
        ) : (
          <>
            <PageHeader
              eyebrow={t(NS, "eyebrow")}
              title={t(NS, "title")}
              description={people.data ? `${organisation ? `${organisation} · ` : ""}${t(NS, "active_count", { count: activeCount })}` : t(NS, "description")}
              actions={
                <>
                  <MenuButton label={t(NS, "export")} icon={Download} actions={[{ label: t(NS, "export_csv"), icon: Download, onSelect: exportAll, disabled: rows.length === 0 }]} />
                  {canEdit && <Button icon={Upload} onClick={() => setImportOpen(true)}>{t(NS, "import")}</Button>}
                  {canEdit && <Button variant="primary" icon={UserPlus} onClick={add}>{t(NS, "add_employee")}</Button>}
                </>
              }
            />
            <Tabs.Root className={ui.fit} value={section} onValueChange={(value) => setSection(value as SectionId)}>
              <Tabs.List className={cx(ui.tabsList, overflowTabsClass)} aria-label={t(NS, "sections_aria")}>
                {SECTIONS.filter(({ id }) => id !== "flags" || showFlags).map(({ id, icon: Icon }) => (
                  <Tabs.Tab key={id} value={id} className={ui.tab}>
                    <Icon aria-hidden="true" />{t(NS, `section_${id}`)}{counts[id] !== undefined && <span className={ui.tabCount}>{counts[id]}</span>}
                  </Tabs.Tab>
                ))}
                <Tabs.Indicator className={ui.tabIndicator} />
                <OverflowMore />
              </Tabs.List>
              <div className={`${ui.fit} ${styles.fit}`}>
                <Tabs.Panel className={ui.fitPane} value="overview"><Overview data={people.data} people={rows} onOpen={open} onShow={(id) => setSection(id as SectionId)} /></Tabs.Panel>
                <Tabs.Panel className={ui.fitPane} value="directory">
                  <Directory rows={rows} loading={people.isLoading} error={people.error ? apiMessage(t, people.error) : null} onRetry={() => void people.mutate()} canEdit={canEdit} onOpen={open} onEdit={edit} onAdd={add} />
                </Tabs.Panel>
                <Tabs.Panel className={ui.fitPane} value="organisation"><Organisation data={people.data} people={rows} canSeeGroup={isEntitled("people.legal_entities.group_structure")} onOpen={open} /></Tabs.Panel>
                <Tabs.Panel className={ui.fitPane} value="positions"><Positions /></Tabs.Panel>
                {showFlags && <Tabs.Panel className={ui.fitPane} value="flags"><Flags canManageRules={RULE_ROLES.has(String(user?.role ?? "").toUpperCase())} onOpenEmployee={openById} /></Tabs.Panel>}
                <Tabs.Panel className={ui.fitPane} value="audit"><Audit rows={people.data ? people.data.auditTrail : people.error ? null : []} onOpenEmployee={openById} /></Tabs.Panel>
              </div>
            </Tabs.Root>
          </>
        )}
      </div>

      <EmployeeForm
        open={form !== null}
        mode={form?.mode ?? "create"}
        employeeId={form?.id ?? null}
        directory={people.data?.directory ?? []}
        onClose={() => setForm(null)}
        onSaved={({ id, name, mode }) => {
          setForm(null);
          void people.mutate();
          void mutateCache((key) => typeof key === "string" && key.startsWith(`/api/v1/people/${id}`));
          void mutateCache((key) => typeof key === "string" && key.startsWith(`/api/v1/career-history/`));
          showToast?.(t(NS, mode === "edit" ? "toast_updated_title" : "toast_added_title"), t(NS, mode === "edit" ? "toast_updated_body" : "toast_added_body", { name }), "success");
          if (mode === "create") setOpenPersonId(id);
        }}
      />
      <BulkOnboardingModal isOpen={importOpen} onClose={() => { setImportOpen(false); void people.mutate(); }} onIngest={() => void people.mutate()} />
    </Scope>
  );
}

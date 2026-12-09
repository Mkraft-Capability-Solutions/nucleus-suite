"use client";

import { useMemo, useState } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowUpRight, DoorOpen, LayoutGrid, ListChecks, UserPlus } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Alert, Button, MenuButton, PageHeader, Panel, Scope, SkeletonRows, cx, ui, type MenuAction } from "@/design/redesign/ui";
import { OverflowMore, overflowTabsClass } from "@/components/Common/OverflowTabs";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useTeam, useViewer, viewerAccess } from "@/modules/attendance/data";
import { usePeople } from "@/modules/core-hr/data";
import { useClearance, useJoiners, useTemplates, groupCases } from "./data";
import Exits from "./Exits";
import { isOpenJoiner, monthBounds } from "./format";
import { StartExitForm, StartOnboardingForm, type PersonOption } from "./forms";
import Joiners from "./Joiners";
import { useLc } from "./shared";
import Templates from "./Templates";
import styles from "./Lifecycle.module.css";

/**
 * Onboarding & exit (redesigned): joiners and their checklists, exits with no-dues clearance and
 * full & final, and the onboarding checklists themselves, on the existing lifecycle APIs. Letters,
 * assets, probation, recognition and workflows have screens of their own; the Related section links there.
 */

type SectionId = "joiners" | "exits" | "templates" | "related";

/** Menu items (navigation catalog ids) that open a particular section. */
const SUB_FEATURE_SECTION: Record<string, SectionId> = {
  joining_chain: "joiners", milestones: "joiners", induction_tasks: "joiners", chains: "joiners", core_onboarding: "joiners",
  clearance_board: "exits", resignation_exit: "exits",
  studio: "templates",
};

/** Screens that live on their own menu items and are reached from the Related section. */
const RELATED: ReadonlyArray<{ nav: string; key: string }> = [
  { nav: "letters_register", key: "letters" },
  { nav: "asset_register", key: "assets" },
  { nav: "probation_confirmation", key: "probation" },
  { nav: "recognition_register", key: "recognition" },
  { nav: "platform_workflows", key: "workflows" },
];

const SECTION_ORDER: readonly SectionId[] = ["joiners", "exits", "templates", "related"];
const SECTION_ICON = { joiners: UserPlus, exits: DoorOpen, templates: ListChecks, related: LayoutGrid } as const;

type AuthShape = { isEntitled: (key: string) => boolean; isNavItemEnabled: (id: string) => boolean; tenantAccess?: { tenant?: { name?: string } } | null };

export default function LifecycleWorkspace({ activeSubFeature, onOpenNav }: { activeSubFeature?: string | null; onOpenNav?: (navId: string) => void }) {
  const { tr, date } = useLc("workspace");
  const { isEntitled, isNavItemEnabled, tenantAccess } = useAuth() as unknown as AuthShape;
  const viewer = useViewer();
  const access = viewerAccess(viewer.data);
  const permissions = viewer.data?.permissions ?? [];
  const canManage = permissions.includes("employee.write");
  const canSettle = permissions.includes("payroll.run") && isEntitled("payroll.full_and_final");
  const selfId = viewer.data?.employeeId ?? null;
  const ready = Boolean(viewer.data);
  const tenantWide = access.tenantWide;

  const [chosen, setSection] = useState<SectionId | null>(activeSubFeature ? SUB_FEATURE_SECTION[activeSubFeature] ?? null : null);
  const [lastSubFeature, setLastSubFeature] = useState(activeSubFeature);
  const [form, setForm] = useState<"onboarding" | "exit" | null>(null);
  if (activeSubFeature !== lastSubFeature) {
    setLastSubFeature(activeSubFeature);
    const next = activeSubFeature ? SUB_FEATURE_SECTION[activeSubFeature] : undefined;
    if (next) setSection(next);
  }

  const related = RELATED.filter((entry) => onOpenNav && isNavItemEnabled(entry.nav));
  const visible: Record<SectionId, boolean> = {
    joiners: isEntitled("lifecycle.onboarding"),
    exits: isEntitled("lifecycle.exit") && (canManage || access.seesTeam),
    templates: isEntitled("lifecycle.onboarding") && canManage,
    related: related.length > 0,
  };
  const section: SectionId = chosen && visible[chosen] ? chosen : SECTION_ORDER.find((id) => visible[id]) ?? "joiners";

  // HR sees everyone; a manager their reporting line; anyone else only their own onboarding.
  const month = monthBounds();
  const team = useTeam(month.from, month.to, ready && !canManage && access.seesTeam);
  const scope = (() => {
    if (canManage || tenantWide) return null;
    const ids = new Set([...(team.data?.employees ?? []).map((member) => member.id), ...(selfId ? [selfId] : [])]);
    return (employeeId: string) => ids.has(employeeId);
  })();

  const joiners = useJoiners(ready && visible.joiners);
  const clearance = useClearance(ready && visible.exits);
  const templates = useTemplates(ready && canManage);
  const people = usePeople();
  const options = useMemo<PersonOption[]>(() => (people.data?.directory ?? [])
    .filter((row) => row.status === "active")
    .sort((a, b) => (b.joining_date ?? "").localeCompare(a.joining_date ?? ""))
    .map((row) => {
      const name = `${row.first_name} ${row.last_name}`.trim();
      return { id: row.id, name, code: row.employee_code, label: row.joining_date ? tr("person_joined", { name, code: row.employee_code, date: date(row.joining_date) }) : tr("person", { name, code: row.employee_code }), joiningDate: row.joining_date };
    }), [people.data, tr, date]);

  const openJoiners = (joiners.data ?? []).filter((row) => (!scope || scope(row.employeeId)) && isOpenJoiner(row)).length;
  const openExits = groupCases(clearance.data ?? []).filter((entry) => !entry.settledCase).length;
  const organisation = tenantAccess?.tenant?.name ?? "";
  const actions: MenuAction[] = [
    ...(visible.joiners ? [{ label: tr("action_onboarding"), icon: UserPlus, onSelect: () => setForm("onboarding") }] : []),
    ...(isEntitled("lifecycle.exit") ? [{ label: tr("action_exit"), icon: DoorOpen, onSelect: () => setForm("exit") }] : []),
  ];
  const counts: Partial<Record<SectionId, number>> = { joiners: openJoiners || undefined, exits: openExits || undefined };
  const refresh = () => { void joiners.mutate(); void clearance.mutate(); };

  return (
    <Scope module="lifecycle" className={ui.fit}>
      <div className={cx(ui.page, ui.fit)}>
        <PageHeader
          eyebrow={organisation ? tr("eyebrow_org", { organisation }) : tr("eyebrow")}
          title={tr("title")}
          description={tr("description")}
          actions={canManage && actions.length > 0 ? <MenuButton label={tr("start")} variant="primary" icon={UserPlus} actions={actions} /> : undefined}
        />

        {viewer.error ? <Alert tone="danger">{userErrorMessage(viewer.error)}</Alert> : !viewer.data ? <Panel><SkeletonRows rows={6} columns={5} /></Panel> : (
          <Tabs.Root className={ui.fit} value={section} onValueChange={(value) => setSection(value as SectionId)}>
            <Tabs.List className={cx(ui.tabsList, overflowTabsClass)} aria-label={tr("sections_aria")}>
              {SECTION_ORDER.filter((id) => visible[id]).map((id) => {
                const Icon = SECTION_ICON[id];
                return (
                  <Tabs.Tab key={id} value={id} className={ui.tab}><Icon aria-hidden="true" />{tr(`section_${id}`)}{counts[id] !== undefined && <span className={ui.tabCount}>{counts[id]}</span>}</Tabs.Tab>
                );
              })}
              <Tabs.Indicator className={ui.tabIndicator} />
              <OverflowMore />
            </Tabs.List>
            <div className={cx(ui.fit, styles.tabsBody)}>
              {visible.joiners && <Tabs.Panel className={ui.fitPane} value="joiners"><Joiners canManage={canManage} scope={scope} onStart={() => setForm("onboarding")} /></Tabs.Panel>}
              {visible.exits && <Tabs.Panel className={ui.fitPane} value="exits"><Exits canManage={canManage} canSettle={canSettle} onStart={() => setForm("exit")} /></Tabs.Panel>}
              {visible.templates && <Tabs.Panel className={ui.fitPane} value="templates"><Templates canManage={canManage} /></Tabs.Panel>}
              {visible.related && (
                <Tabs.Panel className={ui.fitPane} value="related">
                  <Panel title={tr("related_title")} subtitle={tr("related_subtitle")} flush>
                    <ul className={styles.related}>
                      {related.map((entry) => (
                        <li key={entry.nav}>
                          <button type="button" className={styles.relatedLink} onClick={() => onOpenNav?.(entry.nav)}>
                            <span className={styles.person}><span className={styles.personName}>{tr(`related_${entry.key}`)}</span><span className={styles.sub}>{tr(`related_${entry.key}_hint`)}</span></span>
                            <ArrowUpRight aria-hidden="true" className={styles.relatedIcon} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                </Tabs.Panel>
              )}
            </div>
          </Tabs.Root>
        )}
      </div>

      {form === "onboarding" && <StartOnboardingForm people={options} templates={templates.data ?? []} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh(); setSection("joiners"); }} />}
      {form === "exit" && <StartExitForm people={options} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh(); setSection("exits"); }} />}
    </Scope>
  );
}

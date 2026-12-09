"use client";

import { useEffect, useState } from "react";
import { useSWRConfig } from "swr";
import { Tabs } from "@base-ui/react/tabs";
import { BookOpen, CalendarPlus, CalendarRange, Gift, Inbox, ListChecks, ScrollText, Upload, UserRound } from "lucide-react";
import PolicyHandbookModal from "@/components/Policies/PolicyHandbookModal";
import { OverflowMore, overflowTabsClass } from "@/components/Common/OverflowTabs";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/context/I18nContext";
import { Alert, Button, PageHeader, Panel, Scope, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useTeam, useViewer, viewerAccess } from "@/modules/attendance/data";
import { usePeople } from "@/modules/core-hr/data";
import LeaveApplicationDialog from "@/components/Leave/LeaveApplicationDialog";
import { LEAVE_CHANGED } from "@/components/Leave/leave-client";
import type { LeaveTypeOption, PersonOption } from "./shared";
import CompOff from "./CompOff";
import { useBalanceSummary, useLeaveTypes, useRegister } from "./data";
import { COMP_OFF_CODE, DEFAULT_LEAVE_CODES, LEAVE_NS, isPending, monthOf, monthRange } from "./format";
import LeaveRules from "./LeaveRules";
import MyLeave from "./MyLeave";
import Register from "./Register";
import WhosAway from "./WhosAway";
import styles from "./Leave.module.css";

/**
 * Leave (redesigned): one's own balances and requests, approvals, who is away, the organisation's
 * register, compensatory off and the rules, on the existing leave APIs. Sections follow the person's
 * permissions (GET /api/v1/identity/context) and the organisation's plan; the APIs check both again.
 */

const NS = "modules.Leave.Workspace";

type SectionId = "mine" | "approvals" | "away" | "all" | "compoff" | "rules";

const SECTIONS: Array<{ id: SectionId; icon: typeof Inbox }> = [
  { id: "mine", icon: UserRound },
  { id: "approvals", icon: Inbox },
  { id: "away", icon: CalendarRange },
  { id: "all", icon: ListChecks },
  { id: "compoff", icon: Gift },
  { id: "rules", icon: ScrollText },
];

/** Navigation sub-features (navigation.catalog.json and older screen ids) -> the section that holds them. */
const SUB_FEATURE_SECTION: Record<string, SectionId> = {
  core_leaves: "mine", leave_workspace: "mine", leave_requests: "mine", leave_ledger: "mine", balances_apply: "mine",
  approval_inbox: "approvals", leave_approval: "approvals", approval_pipeline: "approvals",
  early_return: "all", early_return_recredit: "all", leave_report: "all",
  comp_off: "compoff", coff_lapse: "compoff", compensatory_off: "compoff", comp_off_clock: "compoff",
  leave_policy_admin: "rules", leave_types: "rules", policy_matrix: "rules",
};

type AuthShape = { isEntitled: (key: string) => boolean; tenantAccess?: { tenant?: { name?: string } } | null };

export default function LeaveWorkspace({ activeSubFeature }: { activeSubFeature?: string | null }) {
  const { t } = useTranslation();
  const { isEntitled, tenantAccess } = useAuth() as unknown as AuthShape;
  const viewer = useViewer();
  const { mutate: mutateCache } = useSWRConfig();
  const access = viewerAccess(viewer.data);
  const selfId = viewer.data?.employeeId ?? null;
  const canApprove = Boolean(viewer.data?.permissions.includes("leave.approve"));
  const tenantWide = access.tenantWide;
  const compOffOn = isEntitled("leave.comp_off");
  const ready = Boolean(viewer.data);

  const [chosen, setSection] = useState<SectionId | null>(activeSubFeature ? SUB_FEATURE_SECTION[activeSubFeature] ?? null : null);
  const [lastSubFeature, setLastSubFeature] = useState(activeSubFeature);
  const [applying, setApplying] = useState(false);
  const [handbook, setHandbook] = useState(false);
  // Every apply entry (button, assistant, `nucleus:open_leave_apply`) opens the one canonical leave application dialog;
  // a successful leave write anywhere refreshes this workspace's leave data.
  useEffect(() => {
    const open = () => setApplying(true);
    const refresh = () => void mutateCache((key) => typeof key === "string" && key.startsWith("/api/v1/leave"));
    window.addEventListener("nucleus:open_leave_apply", open);
    window.addEventListener(LEAVE_CHANGED, refresh);
    return () => {
      window.removeEventListener("nucleus:open_leave_apply", open);
      window.removeEventListener(LEAVE_CHANGED, refresh);
    };
  }, [mutateCache]);
  if (activeSubFeature !== lastSubFeature) {
    setLastSubFeature(activeSubFeature);
    const next = activeSubFeature ? SUB_FEATURE_SECTION[activeSubFeature] : undefined;
    if (next) setSection(next);
  }

  const visible: Record<SectionId, boolean> = {
    mine: Boolean(selfId),
    approvals: canApprove,
    away: access.seesTeam,
    all: access.tenantWide,
    compoff: compOffOn,
    rules: isEntitled("leave.policies"),
  };
  const firstVisible = SECTIONS.find(({ id }) => visible[id])?.id ?? "rules";
  const section: SectionId = chosen && visible[chosen] ? chosen : firstVisible;

  // A manager sees their reporting line (the attendance scope); HR the whole organisation.
  const month = monthRange(monthOf(new Date()));
  const team = useTeam(month.from, month.to, ready && access.seesTeam && !access.tenantWide);
  const scope: Set<string> | null = tenantWide ? null : new Set([...(team.data?.employees ?? []).map((member) => member.id), ...(selfId ? [selfId] : [])]);

  const people = usePeople();
  const directory = people.data?.directory ?? [];
  const selfCode = directory.find((row) => row.id === selfId)?.employee_code ?? null;
  const options: PersonOption[] = directory
    .filter((row) => row.status === "active" && (tenantWide || row.id === selfId || Boolean(scope?.has(row.id))))
    .map((row) => ({ id: row.id, label: `${`${row.first_name} ${row.last_name}`.trim()} (${row.employee_code})` }))
    .sort((a, b) => (a.id === selfId ? -1 : b.id === selfId ? 1 : a.label.localeCompare(b.label)));
  // Applying on someone's behalf is for approvers and HR; everyone else applies for themselves.
  const applyFor = canApprove || access.tenantWide ? options : options.filter((option) => option.id === selfId);

  const leaveTypes = useLeaveTypes();
  const offered: LeaveTypeOption[] = (() => {
    const stored = (leaveTypes.data ?? []).map((row) => ({ code: String(row.attributes.code ?? "").toUpperCase(), name: row.attributes.name ?? null })).filter((row) => row.code);
    const base = stored.length ? stored : leaveTypes.data ? DEFAULT_LEAVE_CODES.map((code) => ({ code, name: null })) : [];
    const withCompOff = compOffOn && base.length && !base.some((row) => row.code === COMP_OFF_CODE) ? [...base, { code: COMP_OFF_CODE, name: t(LEAVE_NS, "comp_off_type") }] : base;
    return withCompOff;
  })();

  const register = useRegister(ready && (canApprove || access.seesTeam));
  const awaiting = (register.data ?? []).filter((row) => isPending(row.raw_status) && row.employee_id !== selfId && (!scope || scope.has(row.employee_id))).length;
  const balances = useBalanceSummary(selfId);
  const organisation = tenantAccess?.tenant?.name ?? "";

  return (
    <Scope module="leave" className={ui.fit}>
      <div className={cx(ui.page, ui.fit)}>
        <PageHeader
          eyebrow={organisation ? t(NS, "eyebrow_org", { organisation }) : t(NS, "eyebrow")}
          title={t(NS, "title")}
          description={t(NS, "description")}
          actions={
            <>
              <Button variant="ghost" icon={BookOpen} onClick={() => setHandbook(true)}>{t(NS, "handbook")}</Button>
              {access.tenantWide && isEntitled("leave.balances") && (
                <Button icon={Upload} onClick={() => window.dispatchEvent(new CustomEvent("nucleus:open_bulk_upload"))}>{t(NS, "upload_balances")}</Button>
              )}
              {applyFor.length > 0 && offered.length > 0 && <Button variant="primary" icon={CalendarPlus} onClick={() => setApplying(true)}>{t(NS, "apply")}</Button>}
            </>
          }
        />

        {viewer.error ? <Alert tone="danger">{userErrorMessage(viewer.error)}</Alert> : !viewer.data ? <Panel><SkeletonRows rows={6} columns={5} /></Panel> : (
          <Tabs.Root className={ui.fit} value={section} onValueChange={(value) => setSection(value as SectionId)}>
            <Tabs.List className={cx(ui.tabsList, overflowTabsClass)} aria-label={t(NS, "sections_aria")}>
              {SECTIONS.filter(({ id }) => visible[id]).map(({ id, icon: Icon }) => (
                <Tabs.Tab key={id} value={id} className={ui.tab}>
                  <Icon aria-hidden="true" />{t(NS, `section_${id}`)}
                  {id === "approvals" && awaiting > 0 && <span className={styles.tabBadge} aria-label={t(NS, "waiting_aria", { count: awaiting })}>{awaiting}</span>}
                </Tabs.Tab>
              ))}
              <Tabs.Indicator className={ui.tabIndicator} />
              <OverflowMore />
            </Tabs.List>
            <div className={cx(ui.fit, styles.mt)}>
              {visible.mine && selfId && <Tabs.Panel className={ui.fitPane} value="mine"><MyLeave employeeId={selfId} onApply={() => setApplying(true)} /></Tabs.Panel>}
              {visible.approvals && <Tabs.Panel className={ui.fitPane} value="approvals"><Register mode="approvals" canApprove={canApprove} canRecordReturn={access.tenantWide} selfId={selfId} scope={scope} /></Tabs.Panel>}
              {visible.away && <Tabs.Panel className={ui.fitPane} value="away"><WhosAway scope={scope} /></Tabs.Panel>}
              {visible.all && <Tabs.Panel className={ui.fitPane} value="all"><Register mode="all" canApprove={canApprove} canRecordReturn={access.tenantWide} selfId={selfId} scope={null} /></Tabs.Panel>}
              {visible.compoff && <Tabs.Panel className={ui.fitPane} value="compoff"><CompOff selfCode={selfCode} canGrant={access.canDecide} people={options} /></Tabs.Panel>}
              {visible.rules && <Tabs.Panel className={ui.fitPane} value="rules"><LeaveRules /></Tabs.Panel>}
            </div>
          </Tabs.Root>
        )}
      </div>

      <LeaveApplicationDialog open={applying} onClose={() => setApplying(false)} />
      <PolicyHandbookModal isOpen={handbook} onClose={() => setHandbook(false)} />
    </Scope>
  );
}

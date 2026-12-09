"use client";

import { useState, type ReactNode } from "react";
import { BellRing, Briefcase, ClipboardList, Megaphone, RefreshCw, Users } from "lucide-react";
import OverflowTabs from "@/components/Common/OverflowTabs";
import { NavPageTitle } from "@/lib/nav-page-title";
import base from "../../RecruitmentView.module.css";
import type { Translate } from "../../workspaceHttp";
import { SourceState } from "../parts";
import ActionModal from "./ActionModal";
import ApplicationList from "./ApplicationList";
import ApplyModal from "./ApplyModal";
import JobBoard from "./JobBoard";
import { stageLabel } from "./labels";
import { ClosePostingModal, OpenPostingModal } from "./PostingModal";
import { IM_NS, TERMINAL_STAGES, type ActionName, type InternalApplication, type InternalJob, type InternalJobBoard } from "./types";
import { useInternalJobs } from "./useInternalJobs";

type Toast = (title: string, message: string, type?: "success" | "error" | "info" | "warning") => void;
type Tab = "board" | "mine" | "team" | "pipeline";
type Modal =
  | { kind: "apply"; job: InternalJob }
  | { kind: "post" }
  | { kind: "close"; job: InternalJob }
  | { kind: "action"; application: InternalApplication; action: ActionName }
  | null;

type Props = { t: Translate; locale: string; toast: Toast };

const active = (application: InternalApplication) => !TERMINAL_STAGES.includes(application.stage);

/**
 * Internal job postings (IJP): the board of approved requisitions opened to employees, the employee's own
 * applications, the current manager's acknowledgements, and the recruiter's internal pipeline with the handoff to the
 * existing transfer workflow. Every figure is read from GET /api/v1/internal-jobs.
 */
export default function InternalMobilityScreen({ t, locale, toast }: Props) {
  const data = useInternalJobs(t);
  const [chosen, setChosen] = useState<Tab | null>(null);
  const [modal, setModal] = useState<Modal>(null);
  const board = data.state.status === "ready" ? data.state.data : null;
  const caps = board?.capabilities ?? null;

  const mine = board ? board.applications.filter((application) => application.isMine) : [];
  const team = board ? board.applications.filter((application) => !application.isMine && (application.isMyReport || (caps?.acknowledgeAll === true && application.acknowledgement === null && active(application)))) : [];
  const pipeline = board && caps?.recruit ? board.applications.filter((application) => !application.isMine) : [];
  const awaitingMe = team.filter((application) => application.actions.some((gate) => gate.action === "acknowledge" && gate.allowed)).length;

  const tabs: Array<{ id: Tab; icon: ReactNode; label: string; badge?: number; show: boolean }> = [
    { id: "board", icon: <Briefcase size={16} aria-hidden="true" />, label: t(`${IM_NS}.tab_board`, "Job board"), badge: board?.jobs.filter((job) => job.posting.status === "open").length, show: true },
    { id: "mine", icon: <ClipboardList size={16} aria-hidden="true" />, label: t(`${IM_NS}.tab_mine`, "My applications"), badge: mine.length, show: caps?.apply === true },
    { id: "team", icon: <BellRing size={16} aria-hidden="true" />, label: t(`${IM_NS}.tab_team`, "Manager acknowledgements"), badge: awaitingMe, show: caps?.acknowledgeTeam === true || caps?.acknowledgeAll === true },
    { id: "pipeline", icon: <Users size={16} aria-hidden="true" />, label: t(`${IM_NS}.tab_pipeline`, "Recruiter pipeline"), badge: pipeline.filter(active).length, show: caps?.recruit === true },
  ];
  const visible = tabs.filter((tab) => tab.show);
  const tab: Tab = chosen && visible.some((entry) => entry.id === chosen) ? chosen : "board";

  const done = (title: string, body: string) => {
    setModal(null);
    toast(title, body, "success");
    data.reload();
  };

  const renderPanel = (value: InternalJobBoard) => {
    switch (tab) {
      case "board":
        return <JobBoard t={t} locale={locale} jobs={value.jobs} capabilities={value.capabilities} onApply={(job) => setModal({ kind: "apply", job })} onOpenApplication={() => setChosen("mine")} onClose={(job) => setModal({ kind: "close", job })} />;
      case "mine":
        return <ApplicationList t={t} locale={locale} applications={mine} offered={["withdraw"]} showApplicant={false} emptyText={t(`${IM_NS}.mine_empty`, "You have not applied for an internal job yet.")} onAction={(application, action) => setModal({ kind: "action", application, action })} />;
      case "team":
        return <ApplicationList t={t} locale={locale} applications={team} offered={["acknowledge"]} showApplicant emptyText={t(`${IM_NS}.team_empty`, "No internal application is waiting for a manager's acknowledgement.")} onAction={(application, action) => setModal({ kind: "action", application, action })} />;
      case "pipeline":
        return <ApplicationList t={t} locale={locale} applications={pipeline} offered={["advance", "handoff", "decline"]} showApplicant emptyText={t(`${IM_NS}.pipeline_empty`, "No internal applicant is in the pipeline.")} onAction={(application, action) => setModal({ kind: "action", application, action })} />;
      default: {
        const exhaustive: never = tab;
        return exhaustive;
      }
    }
  };

  return (
    <div className={base.container}>
      <div className={base.headerRow}>
        <div className={base.titleBlock}>
          <h2><NavPageTitle fallback={t(`${IM_NS}.title`, "Internal mobility and job postings")} /></h2>
          <p>{t(`${IM_NS}.subtitle`, "Internal job postings with eligibility rules, applications, the current manager's acknowledgement and the handoff to the transfer workflow.")}</p>
        </div>
        <div className={base.actions}>
          <button type="button" className={base.btnSecondary} onClick={data.reload}><RefreshCw size={15} aria-hidden="true" />{t(`${IM_NS}.refresh`, "Refresh")}</button>
          {caps?.manage && (
            <button type="button" className={base.btnPrimary} onClick={() => setModal({ kind: "post" })}><Megaphone size={16} aria-hidden="true" />{t(`${IM_NS}.post_job`, "Post internal job")}</button>
          )}
        </div>
      </div>

      <div className={base.statsGrid}>
        <Stat tone={base.toneInfo} icon={<Briefcase size={22} />} label={t(`${IM_NS}.kpi_open`, "Open internal jobs")} value={board ? board.jobs.filter((job) => job.posting.status === "open").length : null} status={data.state.status} t={t} locale={locale} />
        {caps?.apply && <Stat tone={base.toneSignal} icon={<ClipboardList size={22} />} label={t(`${IM_NS}.kpi_mine`, "My active applications")} value={mine.filter(active).length} status={data.state.status} t={t} locale={locale} />}
        {(caps?.acknowledgeTeam || caps?.acknowledgeAll) && <Stat tone={base.tonePending} icon={<BellRing size={22} />} label={t(`${IM_NS}.kpi_ack`, "Awaiting my acknowledgement")} value={awaitingMe} status={data.state.status} t={t} locale={locale} />}
        {caps?.recruit && <Stat tone={base.toneAgent} icon={<Users size={22} />} label={t(`${IM_NS}.kpi_pipeline`, "Internal applicants in pipeline")} value={pipeline.filter(active).length} status={data.state.status} t={t} locale={locale} />}
      </div>

      {visible.length > 1 && (
        <OverflowTabs className={base.tabNav} aria-label={t(`${IM_NS}.tabs_label`, "Internal mobility sections")}>
          {visible.map((entry) => (
            <button key={entry.id} type="button" role="tab" aria-selected={tab === entry.id} className={`${base.tabBtn} ${tab === entry.id ? base.activeTab : ""}`} onClick={() => setChosen(entry.id)}>
              {entry.icon}{entry.label}{entry.badge !== undefined && entry.badge > 0 && <span className={`${base.badge} ${base.badgeInfo}`}>{new Intl.NumberFormat(locale || undefined).format(entry.badge)}</span>}
            </button>
          ))}
        </OverflowTabs>
      )}

      <div role="tabpanel" aria-live="polite">
        <SourceState t={t} source={data.state} onRetry={data.reload}>{renderPanel}</SourceState>
      </div>

      {modal?.kind === "apply" && (
        <ApplyModal t={t} job={modal.job} onClose={() => setModal(null)}
          onApplied={(role) => { setChosen("mine"); done(t(`${IM_NS}.applied_toast`, "Application submitted"), t(`${IM_NS}.applied_toast_body`, "Your manager has been notified about your application for {role}.", { role })); }} />
      )}
      {modal?.kind === "post" && board && (
        <OpenPostingModal t={t} postable={board.postable} today={board.asOf} onClose={() => setModal(null)}
          onPosted={(code, closesOn) => done(t(`${IM_NS}.posted_toast`, "Internal job posted"), t(`${IM_NS}.posted_toast_body`, "{code} is open to internal applicants until {date}.", { code, date: new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${closesOn}T00:00:00Z`)) }))} />
      )}
      {modal?.kind === "close" && (
        <ClosePostingModal t={t} job={modal.job} onClose={() => setModal(null)}
          onClosed={(code) => done(t(`${IM_NS}.closed_toast`, "Internal posting closed"), t(`${IM_NS}.closed_toast_body`, "{code} no longer accepts applications.", { code }))} />
      )}
      {modal?.kind === "action" && board && (
        <ActionModal t={t} application={modal.application} action={modal.action} today={board.asOf} onClose={() => setModal(null)}
          onDone={(name, stage) => done(t(`${IM_NS}.done_toast`, "Application updated"), t(`${IM_NS}.done_toast_body`, "{name}: {stage}.", { name, stage: stageLabel(t, stage) }))} />
      )}
    </div>
  );
}

function Stat({ tone, icon, label, value, status, t, locale }: { tone: string; icon: ReactNode; label: string; value: number | null; status: string; t: Translate; locale: string }) {
  const text = value !== null && status === "ready"
    ? new Intl.NumberFormat(locale || undefined).format(value)
    : status === "loading" ? t("common.loading", "Loading…") : t("common.not_available", "Not available");
  return (
    <div className={base.statCard}>
      <div className={`${base.statIcon} ${tone}`} aria-hidden="true">{icon}</div>
      <div>
        <div className={status === "ready" ? base.statValue : `${base.statValue} ${base.statValueMuted}`}>{text}</div>
        <div className={base.statLabel}>{label}</div>
      </div>
    </div>
  );
}

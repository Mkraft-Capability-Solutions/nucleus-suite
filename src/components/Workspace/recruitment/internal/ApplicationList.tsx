"use client";

import base from "../../RecruitmentView.module.css";
import type { Translate } from "../../workspaceHttp";
import { formatDate } from "../parts";
import { actionLabel, clearanceLabel, mobilityStatusLabel, reasonLabel, stageLabel, stageTone } from "./labels";
import styles from "./InternalMobility.module.css";
import { IM_NS, NEXT_STAGE, type ActionName, type InternalApplication, type Stage } from "./types";

type Props = {
  t: Translate;
  locale: string;
  applications: InternalApplication[];
  /** Which actions this list offers; the gate on each row still decides whether one is enabled. */
  offered: readonly ActionName[];
  showApplicant: boolean;
  emptyText: string;
  onAction: (application: InternalApplication, action: ActionName) => void;
};

const TONE_CLASS = {
  info: base.badgeInfo,
  pending: base.badgeWarning,
  success: base.badgeSuccess,
  danger: base.badgeDanger,
  muted: base.badgeMuted,
  purple: base.badgePurple,
} as const;

const PATH: readonly Stage[] = ["applied", "screening", "interview", "selected", "handed_off"];

function Timeline({ t, application }: { t: Translate; application: InternalApplication }) {
  const reached = PATH.indexOf(application.stage);
  return (
    <ol className={styles.timeline} aria-label={t(`${IM_NS}.history`, "Progress")}>
      {PATH.map((stage, index) => {
        const state = reached === -1 ? (application.history.some((entry) => entry.stage === stage) ? "done" : "todo") : index < reached ? "done" : index === reached ? "current" : "todo";
        return (
          <li key={stage} className={`${styles.step} ${state === "done" ? styles.stepDone : ""} ${state === "current" ? styles.stepCurrent : ""}`} aria-current={state === "current" ? "step" : undefined}>
            {stageLabel(t, stage)}
          </li>
        );
      })}
    </ol>
  );
}

/** Internal applications with their stage path, manager notice state and the actions the viewer may take. */
export default function ApplicationList({ t, locale, applications, offered, showApplicant, emptyText, onAction }: Props) {
  if (applications.length === 0) return <p className={base.emptyNote}>{emptyText}</p>;
  return (
    <div className={styles.appList}>
      {applications.map((application) => {
        const gates = application.actions.filter((gate) => offered.includes(gate.action) && gate.reason !== "terminal" && gate.reason !== "already_acknowledged" && gate.reason !== "no_manager" && gate.reason !== "no_next_stage");
        const tone = stageTone(application.stage);
        return (
          <article key={application.id} className={styles.appCard} aria-labelledby={`ija-${application.id}`}>
            <div className={styles.appMain}>
              <div className={styles.jobHead}>
                <div>
                  <h3 id={`ija-${application.id}`} className={styles.jobTitle}>
                    {showApplicant ? application.applicant.name ?? application.applicant.code ?? "" : application.role ?? application.requisitionCode ?? ""}
                  </h3>
                  <span className={base.sub}>
                    {showApplicant
                      ? [application.applicant.designation, application.applicant.department].filter(Boolean).join(" · ")
                      : [application.requisitionCode, application.department].filter(Boolean).join(" · ")}
                  </span>
                  {showApplicant && <span className={base.sub}>{t(`${IM_NS}.applied_for`, "Applied for {role}", { role: [application.role, application.requisitionCode].filter(Boolean).join(" · ") })}</span>}
                </div>
                <span className={`${base.badge} ${TONE_CLASS[tone]}`}>{stageLabel(t, application.stage)}</span>
              </div>
              <Timeline t={t} application={application} />
              <div className={styles.meta}>
                <span>{t(`${IM_NS}.applied_on`, "Applied {date}", { date: formatDate(application.appliedOn, locale) })}</span>
                <span>{application.manager.name ? t(`${IM_NS}.current_manager`, "Current manager: {name}", { name: application.manager.name }) : null}</span>
                <span>{clearanceLabel(t, application.clearance, application.acknowledgement?.at ?? null, locale)}</span>
                {application.mobilityRequestId && <span>{t(`${IM_NS}.mobility_request`, "Transfer request: {status}", { status: mobilityStatusLabel(t, application.mobilityStatus) })}</span>}
              </div>
              {application.statement && <p className={styles.quote}>{application.statement}</p>}
              {application.acknowledgement?.comment && <p className={styles.quote}>{t(`${IM_NS}.manager_comment`, "Manager: {comment}", { comment: application.acknowledgement.comment })}</p>}
            </div>
            {gates.length > 0 && (
              <div className={styles.appActions}>
                {gates.map((gate) => (
                  <button key={gate.action} type="button" className={gate.action === "decline" || gate.action === "withdraw" ? base.btnSecondary : base.btnPrimary}
                    disabled={!gate.allowed} title={gate.allowed ? undefined : reasonLabel(t, gate.reason)} onClick={() => onAction(application, gate.action)}>
                    {actionLabel(t, gate.action, NEXT_STAGE[application.stage])}
                  </button>
                ))}
                {gates.some((gate) => !gate.allowed) && (
                  <span className={styles.gateNote}>{reasonLabel(t, gates.find((gate) => !gate.allowed)?.reason ?? "ok")}</span>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

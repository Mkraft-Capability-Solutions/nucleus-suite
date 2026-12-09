"use client";

import { useState, type FormEvent } from "react";
import { ClipboardList, FileCheck } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, KitDialog, Pill, type FootStatusValue } from "@/components/ui/dialog-kit";
import { NS, fieldErrors, formatDate, todayIso, useSubmit, useT, type Problem } from "./api";
import { isIsoDate } from "./dialog-math";
import type { InspectionEntry } from "./types";
import local from "./ComplianceDialogs.module.css";

const MANAGER_MIN = 2;
const MANAGER_MAX = 160;

/** Certifies a Form 36 visit's directions as complied and closes it: POST /api/v1/compliance (action "close_inspection"). */
export default function InspectionCloseDialog({ entry, onClose, onSaved }: { entry: InspectionEntry; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useT();
  const today = todayIso();
  const [manager, setManager] = useState("");
  const [closureDate, setClosureDate] = useState(today);
  const [problem, setProblem] = useState<Problem | null>(null);
  const { submit, pending } = useSubmit();
  const errors = fieldErrors(problem);
  const nr = t(`${NS}.not_recorded`, "Not recorded");
  const beforeVisit = entry.visitDate !== null && closureDate < entry.visitDate;
  const future = closureDate > today;
  const managerValid = manager.trim().length >= MANAGER_MIN;
  const dateValid = isIsoDate(closureDate) && !beforeVisit && !future;
  const valid = managerValid && dateValid;
  const close = () => { if (!pending) onClose(); };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (!valid) {
      document.getElementById(managerValid ? "insp-closure-date" : "insp-manager")?.focus();
      return;
    }
    setProblem(null);
    const result = await submit("/api/v1/compliance", { action: "close_inspection", inspectionId: entry.id, certifyingManager: manager.trim(), closureDate },
      t(`${NS}.insp_close_failed`, "The inspection entry could not be closed."));
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onSaved();
  };

  const dateError = errors.closureDate ?? (beforeVisit ? t(`${NS}.err_before_visit`, "The closure date cannot precede the visit date.") : future ? t(`${NS}.err_future`, "The date cannot be in the future.") : undefined);
  const status: FootStatusValue = problem ? { tone: "failed", text: problem.message }
    : !managerValid ? { tone: "idle", text: t(`${NS}.insp_foot_manager`, "Name the manager who certifies compliance.") }
      : !dateValid ? { tone: "block", text: dateError ?? t(`${NS}.date_invalid`, "Enter a valid date.") }
        : { tone: "ready", text: t(`${NS}.insp_foot_ready`, "Closing certifies the remedial directions as complied on {date}.", { date: formatDate(closureDate, locale) ?? closureDate }) };

  return (
    <KitDialog archetype="review" open onClose={close} labelledBy="insp-close-title" busy={pending}>
      <DialogFrame titleId="insp-close-title" icon={FileCheck} tone="ok" onSubmit={(event) => void save(event)} onClose={close} closeDisabled={pending}
        title={t(`${NS}.insp_close_title`, "Certify inspector directions as complied")}
        subtitle={t(`${NS}.insp_close_sub`, "{authority} · visit on {date}", { authority: entry.authority, date: formatDate(entry.visitDate, locale) ?? nr })}
        headerExtra={<Pill tone="info">{t(`${NS}.insp_open`, "Open")}</Pill>}
        closeLabel={t(`${NS}.close`, "Close")} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={pending}>{pending ? t(`${NS}.saving`, "Saving…") : t(`${NS}.insp_close_submit`, "Close entry")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="insp-visit-head" icon={ClipboardList} tone="info" title={t(`${NS}.insp_visit`, "Inspection visit")}>
            <FactList label={t(`${NS}.insp_visit`, "Inspection visit")} items={[
              { id: "date", label: t(`${NS}.insp_visit_date`, "Visit date"), value: formatDate(entry.visitDate, locale) ?? nr },
              { id: "authority", label: t(`${NS}.insp_authority`, "Authority"), value: entry.authority },
              { id: "inspector", label: t(`${NS}.insp_inspector`, "Visiting inspector"), value: entry.inspector },
              { id: "purpose", label: t(`${NS}.insp_purpose`, "Purpose"), value: entry.purpose },
            ]} />
            <div>
              <p className={local.quoteLabel}>{t(`${NS}.insp_observations`, "Statutory observations")}</p>
              <p className={local.quote}>{entry.observations ?? nr}</p>
            </div>
            <div>
              <p className={local.quoteLabel}>{t(`${NS}.insp_directions`, "Remedial directions")}</p>
              <p className={local.quote}>{entry.remedialDirections ?? nr}</p>
            </div>
          </DialogSection>
          <DialogSection id="insp-certify-head" step={1} done={valid} title={t(`${NS}.insp_certify_head`, "Certification")}>
            <DialogGrid columns={2}>
              <FilledField id="insp-manager" required label={t(`${NS}.insp_manager`, "Certifying manager")} maxLength={MANAGER_MAX} value={manager} autoFocus
                onChange={(e) => { setManager(e.target.value); setProblem(null); }} error={errors.certifyingManager} />
              <FilledField id="insp-closure-date" type="date" required label={t(`${NS}.insp_closure_date`, "Closure date")} value={closureDate} max={today} min={entry.visitDate ?? undefined}
                onChange={(e) => { setClosureDate(e.target.value); setProblem(null); }} error={dateError} />
            </DialogGrid>
          </DialogSection>
          <Callout tone="warn" title={t(`${NS}.insp_final_title`, "Closing is final")}>
            {t(`${NS}.insp_final_body`, "A closed entry cannot be reopened. Record a new inspector entry for any later visit.")}
          </Callout>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

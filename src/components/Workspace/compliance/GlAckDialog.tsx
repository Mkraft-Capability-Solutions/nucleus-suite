"use client";

import { useState, type FormEvent } from "react";
import { BookOpenCheck, Stamp } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, KitDialog, Pill, type FootStatusValue } from "@/components/ui/dialog-kit";
import { NS, formatDate, formatMoney, formatNumber, useSubmit, useT, type Problem } from "./api";
import { glStatusLabel, glStatusTone } from "./GlParts";
import type { GlBatch } from "./types";

const REF_MIN = 3;
const REF_MAX = 160;

/** Records the document reference the ERP issued for a queued batch: POST /api/v1/compliance/gl-dispatch (action "acknowledge"). */
export default function GlAckDialog({ batch, onClose, onSaved }: { batch: GlBatch; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useT();
  const [ref, setRef] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const { submit, pending } = useSubmit();
  const valid = ref.trim().length >= REF_MIN;
  const nr = t(`${NS}.not_recorded`, "Not recorded");
  const erp = batch.connector ?? t(`${NS}.gl_no_connector`, "No connection linked");
  const money = (minor: number) => formatMoney(minor, batch.currency, locale) ?? t(`${NS}.not_available`, "Not available");
  const close = () => { if (!pending) onClose(); };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (!valid) {
      document.getElementById("gl-ack-ref")?.focus();
      return;
    }
    const result = await submit("/api/v1/compliance/gl-dispatch", { action: "acknowledge", batchId: batch.id, acknowledgementRef: ref.trim() }, t(`${NS}.gl_action_failed`, "The GL batch could not be updated."));
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onSaved();
  };

  const status: FootStatusValue = problem ? { tone: "failed", text: problem.message }
    : valid ? { tone: "ready", text: t(`${NS}.gl_ack_foot_ready`, "Recording marks this batch as posted in {erp}.", { erp }) }
      : { tone: "idle", text: t(`${NS}.gl_ack_foot_idle`, "Enter the reference the ERP issued (at least 3 characters).") };

  return (
    <KitDialog archetype="review" open onClose={close} labelledBy="gl-ack-title" busy={pending}>
      <DialogFrame titleId="gl-ack-title" icon={Stamp} hue={5} onSubmit={(event) => void save(event)} onClose={close} closeDisabled={pending}
        title={t(`${NS}.gl_ack_title`, "Record ERP acknowledgement")}
        subtitle={t(`${NS}.gl_period_target`, "{period} · {erp}", { period: batch.period ?? nr, erp })}
        headerExtra={<Pill tone={glStatusTone(batch.status)}>{glStatusLabel(t, batch.status)}</Pill>}
        closeLabel={t(`${NS}.close`, "Close")} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={pending}>{pending ? t(`${NS}.saving`, "Saving…") : t(`${NS}.gl_ack_submit`, "Record acknowledgement")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="gl-ack-batch" icon={BookOpenCheck} hue={5} title={t(`${NS}.gl_batch_facts`, "Batch")}>
            <FactList label={t(`${NS}.gl_batch_facts`, "Batch")} items={[
              { id: "dr", label: t(`${NS}.gl_debit`, "Debit"), value: money(batch.lineDebitMinor) },
              { id: "cr", label: t(`${NS}.gl_credit`, "Credit"), value: money(batch.lineCreditMinor) },
              { id: "var", label: t(`${NS}.gl_col_variance`, "Variance (Δ)"), value: money(batch.varianceMinor), tone: batch.balanced ? "ok" : "danger" },
              { id: "lines", label: t(`${NS}.gl_lines`, "Journal lines"), value: formatNumber(batch.lines.length, locale) },
              { id: "created", label: t(`${NS}.gl_created`, "Created"), value: formatDate(batch.createdAt, locale) ?? nr, tone: batch.createdAt ? undefined : "muted" },
            ]} />
          </DialogSection>
          <DialogSection id="gl-ack-ref-head" step={1} done={valid} title={t(`${NS}.gl_ack_ref_head`, "ERP document reference")}>
            <FilledField id="gl-ack-ref" required label={t(`${NS}.gl_ack_ref`, "Document reference issued by the ERP")} value={ref} maxLength={REF_MAX} autoFocus
              onChange={(e) => { setRef(e.target.value); setProblem(null); }}
              error={problem?.details.find((d) => d.field === "acknowledgementRef")?.issue ?? (ref.trim() && !valid ? t(`${NS}.err_ack_short`, "Enter at least 3 characters.") : undefined)} />
          </DialogSection>
          <Callout tone="info">{t(`${NS}.gl_ack_note`, "The batch moves from queued to posted. Once posted it can be reconciled against the ERP.")}</Callout>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

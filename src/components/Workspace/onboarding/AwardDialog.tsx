"use client";

import { useRef, useState, type FormEvent } from "react";
import { Award, Send } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, OptionalMark, type FootStatusValue } from "@/components/ui/dialog-kit";
import { localToday, newIdempotencyKey, sendJson, type Translate } from "./api";
import { AwardSummary, categoryChoices, programmeChoices } from "./AwardParts";
import { CITATION_MAX, monthBounds, toMinor, validateNomination, type NominationErrors } from "./dialog-rules";
import EmployeePicker, { type EmployeeOption } from "./EmployeePicker";
import type { RecognitionRegister } from "./RecognitionTab";
import styles from "./OnboardingDialogs.module.css";

/**
 * Nominates an employee through POST /api/v1/recognition-register (action "nominate").
 * Client checks (dialog-rules.ts) mirror `nominateRecognitionSchema` and the register's own rules: a
 * programme, a category, a citation of at least the configured minimum, a period whose end
 * is not before its start, and an award within the programme ceiling. The server stays
 * authoritative (self-nomination, active assignment, nomination window).
 */

const NS = "components.Workspace.OnboardingView";
/** Up to this many programmes are shown as cards; more fall back to a select. */
const PROGRAMME_CARD_LIMIT = 6;
const FIELD_ID: Record<keyof NominationErrors, string> = { nominee: "award-nominee", programmeId: "award-programme", period: "award-period-end", amount: "award-amount", citation: "award-citation" };

export default function AwardDialog({ open, register, onClose, onSaved, formatMoney }: {
  open: boolean;
  register: RecognitionRegister | null;
  onClose: () => void;
  onSaved: () => void;
  formatMoney: (minor: number, currency: string) => string;
}) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as Translate;
  const { showToast } = useHRMS() as { showToast?: (title: string, message: string, tone: string) => void };
  const [nominee, setNominee] = useState<EmployeeOption | null>(null);
  const [programmeId, setProgrammeId] = useState("");
  const [category, setCategory] = useState("star_performer");
  const [amount, setAmount] = useState("");
  const [citation, setCitation] = useState("");
  const [period, setPeriod] = useState<[string, string]>(() => monthBounds(localToday()));
  const [errors, setErrors] = useState<NominationErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);

  const programmes = register?.programmes ?? [];
  const programme = programmes.find((item) => item.id === programmeId) ?? null;
  const minimum = register?.citationMinimum ?? 1;
  const noProgrammes = register !== null && programmes.length === 0;

  const touch = (key?: keyof NominationErrors) => { keyRef.current = null; setServerError(null); if (key) setErrors((current) => ({ ...current, [key]: undefined })); };

  const close = () => {
    if (busy) return;
    keyRef.current = null;
    setErrors({}); setServerError(null); setCitation(""); setAmount(""); setNominee(null);
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !register) return;
    const found = validateNomination({ hasNominee: nominee !== null, programmeId, citation, amount, period, ceilingMinor: programme?.awardCeilingMinor ?? null }, minimum, t,
      (minor) => formatMoney(minor, programme?.currency ?? ""));
    setErrors(found);
    const first = (Object.keys(FIELD_ID) as Array<keyof NominationErrors>).find((key) => found[key]);
    if (first) { document.getElementById(FIELD_ID[first])?.focus(); return; }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    const body: Record<string, unknown> = {
      action: "nominate", recipientEmployeeId: nominee?.id, programmeId, awardCategory: category,
      citation: citation.trim(), periodStart: period[0], periodEnd: period[1],
    };
    if (amount.trim() !== "") { body.awardMinor = toMinor(amount); if (programme) body.currency = programme.currency; }
    const result = await sendJson("/api/v1/recognition-register", { method: "POST", body, idempotencyKey: keyRef.current, fallback: t(`${NS}.err_nominate_failed`, "The nomination could not be saved.") });
    setBusy(false);
    if (!result.ok) {
      const message = result.error?.message ?? t(`${NS}.err_nominate_failed`, "The nomination could not be saved.");
      const details = (result.error?.details ?? []).map((detail) => detail.issue).join(" ");
      setServerError(details ? `${message} ${details}` : message);
      return;
    }
    keyRef.current = null;
    showToast?.(t(`${NS}.toast_nominated_title`, "Nomination raised"), t(`${NS}.toast_nominated_body`, "{name} is nominated and awaits the committee.", { name: nominee?.name ?? "" }), "success");
    setCitation(""); setAmount(""); setNominee(null); setErrors({});
    onSaved();
    onClose();
  };

  const errorCount = Object.values(errors).filter(Boolean).length;
  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : register === null
      ? { tone: "block", text: t(`${NS}.award_register_unavailable`, "The recognition register is not loaded, so a nomination cannot be raised yet.") }
      : noProgrammes
        ? { tone: "block", text: t(`${NS}.award_no_programmes`, "No recognition programme is configured for this organisation. Configure one before nominating.") }
        : errorCount > 0
          ? { tone: "block", text: t(`${NS}.text_foot_fix`, "{count, plural, one {Fix the highlighted field to continue.} other {Fix the # highlighted fields to continue.}}", { count: errorCount }) }
          : nominee && programme
            ? { tone: "ready", text: t(`${NS}.text_foot_nominate`, "Nominates {name} for {programme}; the committee decides before anything is published or paid.", { name: nominee.name, programme: programme.name }) }
            : { tone: "idle", text: t(`${NS}.text_foot_nominate_idle`, "Choose the nominee and the programme to raise the nomination.") };

  return (
    <KitDialog archetype="form" open={open} onClose={close} labelledBy="award-dialog-title" busy={busy}>
      <DialogFrame titleId="award-dialog-title" icon={Award} hue={5} onSubmit={(event) => void submit(event)}
        title={t(`${NS}.award_title`, "Nominate for an award")} subtitle={t(`${NS}.award_subtitle`, "The committee approves the nomination before it is published or paid.")}
        onClose={close} closeLabel={t(`${NS}.close`, "Close")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={busy}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={busy} disabled={register === null || noProgrammes}>
              {busy ? t(`${NS}.saving`, "Saving…") : t(`${NS}.award_submit`, "Submit nomination")}
            </DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.text_award_preview`, "Nomination preview")}
          aside={<AwardSummary nominee={nominee} programme={programme} category={category} period={period} amount={amount} citation={citation} citationMinimum={minimum} errors={errors} t={t} locale={locale} />}>
          {serverError ? <InlineError message={serverError} /> : null}
          {register === null ? <Callout tone="warn">{t(`${NS}.award_register_unavailable`, "The recognition register is not loaded, so a nomination cannot be raised yet.")}</Callout> : null}
          {noProgrammes ? <Callout tone="warn">{t(`${NS}.award_no_programmes`, "No recognition programme is configured for this organisation. Configure one before nominating.")}</Callout> : null}
          <DialogSection id="award-who-head" step={1} done={nominee !== null} title={t(`${NS}.field_nominee`, "Nominee")}>
            <EmployeePicker id="award-nominee" label={t(`${NS}.field_nominee`, "Nominee")} required value={nominee} onChange={(value) => { setNominee(value); touch("nominee"); }}
              error={errors.nominee} describedBy={errors.nominee ? "award-nominee-err" : undefined} />
            {errors.nominee ? <InlineError message={<span id="award-nominee-err">{errors.nominee}</span>} /> : null}
          </DialogSection>
          <DialogSection id="award-programme-head" step={2} done={programme !== null} title={t(`${NS}.field_programme`, "Programme")}>
            {programmes.length > 0 && programmes.length <= PROGRAMME_CARD_LIMIT ? (
              <ChoiceCards name="award-programme" options={programmeChoices(programmes, t, formatMoney)} value={programmeId} firstId="award-programme" invalid={Boolean(errors.programmeId)}
                onChange={(value) => { setProgrammeId(value); touch("programmeId"); }} labelledBy="award-programme-head" />
            ) : (
              <FilledField as="select" id="award-programme" required label={t(`${NS}.field_programme`, "Programme")} value={programmeId} onChange={(event) => { setProgrammeId(event.target.value); touch("programmeId"); }} error={errors.programmeId} disabled={noProgrammes}>
                <option value="">{t(`${NS}.choose`, "Choose…")}</option>
                {programmes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </FilledField>
            )}
            {errors.programmeId && programmes.length > 0 && programmes.length <= PROGRAMME_CARD_LIMIT ? <InlineError message={errors.programmeId} /> : null}
          </DialogSection>
          <DialogSection id="award-category-head" step={3} done title={t(`${NS}.field_category`, "Award category")}>
            <ChoiceCards name="award-category" size="sm" options={categoryChoices(t)} value={category} onChange={(value) => { setCategory(value); touch(); }} labelledBy="award-category-head" />
          </DialogSection>
          <DialogSection id="award-terms-head" step={4} done={!errors.period && !errors.amount} title={t(`${NS}.text_period_amount`, "Period and amount")}>
            <DialogGrid columns={3}>
              <FilledField id="award-period-start" type="date" required label={t(`${NS}.field_period_start`, "Period from")} value={period[0]} onChange={(event) => { setPeriod([event.target.value, period[1]]); touch("period"); }} describedBy={errors.period ? "award-period-end-error" : undefined} />
              <FilledField id="award-period-end" type="date" required label={t(`${NS}.field_period_end`, "Period to")} min={period[0] || undefined} value={period[1]} onChange={(event) => { setPeriod([period[0], event.target.value]); touch("period"); }} error={errors.period} />
              <FilledField id="award-amount" type="number" min="0" step="0.01" inputMode="decimal" value={amount} onChange={(event) => { setAmount(event.target.value); touch("amount"); }} error={errors.amount}
                label={<>{t(`${NS}.field_award_amount`, "Award amount")} <OptionalMark>{t(`${NS}.hint_optional`, "Optional")}</OptionalMark></>}
                hint={programme?.awardCeilingMinor != null ? t(`${NS}.hint_ceiling`, "Up to {max} for this programme.", { max: formatMoney(programme.awardCeilingMinor, programme.currency) }) : t(`${NS}.hint_no_ceiling`, "Leave empty for a non-monetary award.")} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="award-citation-head" step={5} grow done={citation.trim().length >= minimum} title={t(`${NS}.field_citation`, "Citation")}>
            <FilledField as="textarea" id="award-citation" className={styles.reasonField} rows={4} maxLength={CITATION_MAX} required label={t(`${NS}.field_citation`, "Citation")} value={citation}
              onChange={(event) => { setCitation(event.target.value); touch("citation"); }} error={errors.citation}
              hint={t(`${NS}.hint_citation`, "{count} of at least {min} characters.", { count: citation.trim().length, min: minimum })} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

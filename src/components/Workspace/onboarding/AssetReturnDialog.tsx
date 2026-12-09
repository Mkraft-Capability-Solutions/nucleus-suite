"use client";

import { useRef, useState, type FormEvent } from "react";
import { Undo2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import { ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, type FootStatusValue } from "@/components/ui/dialog-kit";
import { localToday, newIdempotencyKey, sendJson, type Translate } from "./api";
import type { AssetRow } from "./AssetsTab";
import { AssetReturnSummary, returnConditionChoices } from "./AssetReturnParts";
import { RECOVERABLE_CONDITIONS, RETURN_LIMITS, returnReasonMinimum, toMinor, validateReturn, type ReturnErrors } from "./dialog-rules";
import styles from "./OnboardingDialogs.module.css";

/**
 * Records an asset return through POST /api/v1/assets/register/{id}/return. Mirrors
 * `returnAssetSchema`: a damaged or lost asset needs a recovery amount (0 allowed) and
 * remarks of at least 10 characters; otherwise a reason of at least 3.
 * Archetype "form": it records a custody event with four inputs and a live outcome, opened from one register row.
 */

const NS = "components.Workspace.OnboardingView";
const FIELD_ID: Record<keyof ReturnErrors, string> = { returnedOn: "asset-return-date", recovery: "asset-return-recovery", reason: "asset-return-reason" };

export default function AssetReturnDialog({ asset, onClose, onReturned }: { asset: AssetRow | null; onClose: () => void; onReturned: () => void }) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as Translate;
  const { showToast } = useHRMS() as { showToast?: (title: string, message: string, tone: string) => void };
  const [condition, setCondition] = useState("good");
  const [returnedOn, setReturnedOn] = useState(localToday);
  const [recovery, setRecovery] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<ReturnErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);

  const recoverable = RECOVERABLE_CONDITIONS.has(condition);
  const minimum = returnReasonMinimum(condition);
  const edited = (key?: keyof ReturnErrors) => { setServerError(null); if (key) setErrors((current) => ({ ...current, [key]: undefined })); };

  const close = () => {
    if (busy) return;
    keyRef.current = null;
    setErrors({}); setServerError(null); setReason(""); setRecovery(""); setCondition("good"); setReturnedOn(localToday());
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!asset || busy) return;
    const found = validateReturn({ condition, returnedOn, recovery, reason, issuedOn: asset.issued_on }, t);
    setErrors(found);
    const first = (Object.keys(FIELD_ID) as Array<keyof ReturnErrors>).find((key) => found[key]);
    if (first) { document.getElementById(FIELD_ID[first])?.focus(); return; }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    const body: Record<string, unknown> = { condition, returnedOn, reason: reason.trim() };
    if (recoverable) body.recoveryAmountMinor = toMinor(recovery);
    const result = await sendJson(`/api/v1/assets/register/${encodeURIComponent(asset.id)}/return`, {
      method: "POST", body, idempotencyKey: keyRef.current, fallback: t(`${NS}.err_return_failed`, "The return could not be recorded."),
    });
    setBusy(false);
    if (!result.ok) {
      setServerError(result.error?.message ?? t(`${NS}.err_return_failed`, "The return could not be recorded."));
      return;
    }
    keyRef.current = null;
    showToast?.(t(`${NS}.toast_returned_title`, "Asset returned"), t(`${NS}.toast_returned_body`, "{asset} is back in store.", { asset: asset.asset_code }), "success");
    setReason(""); setRecovery(""); setCondition("good"); setErrors({});
    onReturned();
  };

  const errorCount = Object.values(errors).filter(Boolean).length;
  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : errorCount > 0
      ? { tone: "block", text: t(`${NS}.text_foot_fix`, "{count, plural, one {Fix the highlighted field to continue.} other {Fix the # highlighted fields to continue.}}", { count: errorCount }) }
      : reason.trim().length < minimum
        ? { tone: "idle", text: t(`${NS}.text_foot_return_idle`, "Choose the condition and give a reason to record the return.") }
        : recoverable
          ? { tone: "warn", text: t(`${NS}.text_foot_return_recovery`, "Ends the custody of {asset} and raises a recovery on full and final settlement.", { asset: asset?.asset_code ?? "" }) }
          : { tone: "ready", text: t(`${NS}.text_foot_return`, "Ends the custody of {asset} on the date entered.", { asset: asset?.asset_code ?? "" }) };

  return (
    <KitDialog archetype="form" open={asset !== null} onClose={close} labelledBy="asset-return-title" busy={busy}>
      {asset ? (
        <DialogFrame titleId="asset-return-title" icon={Undo2} hue={3} onSubmit={(event) => void submit(event)}
          title={t(`${NS}.return_title`, "Record asset return")}
          subtitle={[asset.asset_code, asset.description, asset.holder_name].filter(Boolean).join(" · ")}
          onClose={close} closeLabel={t(`${NS}.close`, "Close")} closeDisabled={busy} status={status}
          actions={(
            <>
              <DialogButton onClick={close} disabled={busy}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
              <DialogButton type="submit" variant="primary" intent={recoverable ? "warning" : "success"} busy={busy} icon={Undo2}>
                {busy ? t(`${NS}.saving`, "Saving…") : t(`${NS}.return_submit`, "Record return")}
              </DialogButton>
            </>
          )}>
          <DialogBody aside={<AssetReturnSummary asset={asset} condition={condition} returnedOn={returnedOn} recovery={recovery} errors={errors} t={t} locale={locale} />}
            asideLabel={t(`${NS}.text_return_summary`, "Return summary")}>
            {serverError ? <InlineError message={serverError} /> : null}
            <DialogSection id="asset-return-condition-head" step={1} done title={t(`${NS}.field_return_condition`, "Condition at return")}>
              <ChoiceCards name="asset-return-condition" size="sm" options={returnConditionChoices(t)} value={condition} firstId="asset-return-condition"
                onChange={(value) => { setCondition(value); edited("recovery"); setErrors((current) => ({ ...current, reason: undefined })); }} labelledBy="asset-return-condition-head" />
            </DialogSection>
            <DialogSection id="asset-return-when-head" step={2} done={!errors.returnedOn && !errors.recovery} title={recoverable ? t(`${NS}.text_when_recovery`, "Date and recovery") : t(`${NS}.field_returned_on`, "Returned on")}>
              <DialogGrid columns={2}>
                <FilledField id="asset-return-date" type="date" required label={t(`${NS}.field_returned_on`, "Returned on")} value={returnedOn} min={asset.issued_on ?? undefined}
                  onChange={(event) => { setReturnedOn(event.target.value); edited("returnedOn"); }} error={errors.returnedOn} />
                {recoverable ? (
                  <FilledField id="asset-return-recovery" type="number" min="0" step="0.01" inputMode="decimal" required label={t(`${NS}.field_recovery`, "Recovery amount")} value={recovery}
                    onChange={(event) => { setRecovery(event.target.value); edited("recovery"); }} error={errors.recovery} hint={t(`${NS}.hint_recovery`, "Raised as a recovery line on full and final settlement.")} />
                ) : null}
              </DialogGrid>
            </DialogSection>
            <DialogSection id="asset-return-reason-head" step={3} grow done={reason.trim().length >= minimum} title={recoverable ? t(`${NS}.field_remarks`, "Remarks") : t(`${NS}.field_reason`, "Reason")}>
              <FilledField as="textarea" id="asset-return-reason" className={styles.reasonField} rows={4} maxLength={RETURN_LIMITS.max} required
                label={recoverable ? t(`${NS}.field_remarks`, "Remarks") : t(`${NS}.field_reason`, "Reason")} value={reason}
                onChange={(event) => { setReason(event.target.value); edited("reason"); }} error={errors.reason}
                hint={t(`${NS}.hint_citation`, "{count} of at least {min} characters.", { count: reason.trim().length, min: minimum })} />
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      ) : null}
    </KitDialog>
  );
}

"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { PackagePlus, UserCheck } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, OptionalMark, Segmented, type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { localToday, newIdempotencyKey, sendJson, type Translate } from "./api";
import { AssetAllocationSummary, assetTypeIcon, hueAt } from "./AssetAllocateParts";
import { ASSET_FIELD_ORDER, ASSET_LIMITS, toMinor, validateAsset, type AssetErrors, type AssetField, type AssetForm } from "./dialog-rules";
import EmployeePicker, { type EmployeeOption } from "./EmployeePicker";
import { picklistOptions } from "./picklistOptions";

/**
 * Register an asset (POST /api/v1/assets/register) and, when a holder is chosen, allocate it
 * (POST /api/v1/assets/register/{id}/allocate). Each step has its own Idempotency-Key kept
 * across retries; if registration succeeded and allocation failed, a retry only allocates.
 * Client rules (dialog-rules.ts) mirror `registerCatalogAssetSchema` and `allocateAssetSchema`.
 */

const NS = "components.Workspace.OnboardingView";
const EMPTY: AssetForm = { assetType: "laptop", brand: "", model: "", assetCode: "", serialNumber: "", condition: "new", value: "", currency: "", issuedOn: "", reason: "" };

export default function AssetAllocateDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as Translate;
  const { showToast } = useHRMS() as { showToast?: (title: string, message: string, tone: string) => void };
  const [form, setForm] = useState<AssetForm>(() => ({ ...EMPTY, issuedOn: localToday() }));
  const [holder, setHolder] = useState<EmployeeOption | null>(null);
  const [errors, setErrors] = useState<AssetErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [registered, setRegistered] = useState(false);
  const keys = useRef<{ register: string | null; allocate: string | null; assetId: string | null }>({ register: null, allocate: null, assetId: null });

  const set = (key: keyof AssetForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setServerError(null);
  };

  const reset = () => {
    keys.current = { register: null, allocate: null, assetId: null };
    setForm({ ...EMPTY, issuedOn: localToday() });
    setHolder(null); setErrors({}); setServerError(null); setAttempted(false); setRegistered(false);
  };

  const close = () => { if (!busy) { reset(); onClose(); } };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const found = validateAsset(form, holder !== null, t);
    setErrors(found);
    setAttempted(true);
    const first = ASSET_FIELD_ORDER.find((field) => found[field]);
    if (first) {
      document.getElementById(`asset-allocate-${first}`)?.focus();
      return;
    }
    setBusy(true);
    setServerError(null);
    if (!keys.current.assetId) {
      keys.current.register ??= newIdempotencyKey();
      const body: Record<string, unknown> = {
        assetCode: form.assetCode.trim(), assetType: form.assetType, brand: form.brand.trim(), model: form.model.trim(),
        serialNumber: form.serialNumber.trim(), condition: form.condition,
      };
      if (form.value.trim() !== "") { body.replacementValueMinor = toMinor(form.value); body.currency = form.currency; }
      const result = await sendJson<{ id: string }>("/api/v1/assets/register", { method: "POST", body, idempotencyKey: keys.current.register, fallback: t(`${NS}.err_register_failed`, "The asset could not be registered.") });
      if (!result.ok || !result.data) {
        setBusy(false);
        setServerError(result.error?.message ?? t(`${NS}.err_register_failed`, "The asset could not be registered."));
        const fieldErrors: AssetErrors = {};
        result.error?.details.forEach((detail) => { if (detail.field in EMPTY) fieldErrors[detail.field as keyof AssetForm] = detail.issue; });
        setErrors(fieldErrors);
        const firstServer = ASSET_FIELD_ORDER.find((field) => fieldErrors[field]);
        if (firstServer) document.getElementById(`asset-allocate-${firstServer}`)?.focus();
        return;
      }
      keys.current.assetId = result.data.id;
      setRegistered(true);
    }
    if (holder && keys.current.assetId) {
      keys.current.allocate ??= newIdempotencyKey();
      const allocated = await sendJson(`/api/v1/assets/register/${encodeURIComponent(keys.current.assetId)}/allocate`, {
        method: "POST",
        body: { employeeId: holder.id, issuedOn: form.issuedOn, conditionAtIssue: form.condition, reason: form.reason.trim() },
        idempotencyKey: keys.current.allocate,
        fallback: t(`${NS}.err_allocate_failed`, "The asset was registered but could not be allocated."),
      });
      if (!allocated.ok) {
        setBusy(false);
        setServerError(t(`${NS}.err_allocate_after_register`, "The asset is registered, but allocation failed: {message}", { message: allocated.error?.message ?? "" }));
        onSaved();
        return;
      }
    }
    setBusy(false);
    showToast?.(
      holder ? t(`${NS}.toast_allocated_title`, "Asset allocated") : t(`${NS}.toast_registered_title`, "Asset registered"),
      holder ? t(`${NS}.toast_allocated_body`, "{asset} is now with {name}.", { asset: form.assetCode.trim(), name: holder.name }) : t(`${NS}.toast_registered_body`, "{asset} is in store and ready to allocate.", { asset: form.assetCode.trim() }),
      "success",
    );
    reset();
    onSaved();
    onClose();
  };

  const field = (key: keyof AssetForm) => ({
    id: `asset-allocate-${key}`,
    value: form[key],
    error: errors[key],
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => set(key, event.target.value),
  });
  const typeOptions: Array<Choice<string>> = picklistOptions("PL_ASSET_TYPE", t).map((option, index) => ({ value: option.value, label: option.label, icon: assetTypeIcon(option.value), hue: hueAt(index) }));
  const conditions = picklistOptions("PL_ASSET_CONDITION", t);
  const errorCount = Object.values(errors).filter(Boolean).length;
  const tag = form.assetCode.trim();

  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : attempted && errorCount > 0
      ? { tone: "block", text: t(`${NS}.text_foot_fix`, "{count, plural, one {Fix the highlighted field to continue.} other {Fix the # highlighted fields to continue.}}", { count: errorCount }) }
      : !tag
        ? { tone: "idle", text: t(`${NS}.text_foot_asset_idle`, "Enter the asset details to register it.") }
        : holder
          ? { tone: "ready", text: t(`${NS}.text_foot_allocate`, "Registers {asset} and hands it to {name}.", { asset: tag, name: holder.name }) }
          : { tone: "ready", text: t(`${NS}.text_foot_register`, "Registers {asset} in store; allocate it later from the register.", { asset: tag }) };

  return (
    <KitDialog archetype="form" open={open} onClose={close} labelledBy="asset-allocate-title" busy={busy}>
      <DialogFrame titleId="asset-allocate-title" icon={PackagePlus} hue={3} onSubmit={(event) => void submit(event)}
        title={t(`${NS}.allocate_title`, "Register and allocate an asset")}
        subtitle={t(`${NS}.allocate_subtitle`, "Catalogue the asset, then optionally hand it to an employee. Leave the holder empty to keep it in store.")}
        onClose={close} closeLabel={t(`${NS}.close`, "Close")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={busy}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy} icon={holder ? UserCheck : PackagePlus}>
              {busy ? t(`${NS}.saving`, "Saving…") : holder ? t(`${NS}.allocate_submit`, "Register and allocate") : t(`${NS}.register_submit`, "Register asset")}
            </DialogButton>
          </>
        )}>
        <DialogBody aside={<AssetAllocationSummary form={form} holder={holder} errors={errors} registered={registered} t={t} locale={locale} />} asideLabel={t(`${NS}.text_asset_summary`, "Asset summary")}>
          {serverError ? <InlineError message={serverError} /> : null}
          <DialogSection id="asset-allocate-type-head" step={1} done title={t(`${NS}.field_asset_type`, "Asset type")}>
            <ChoiceCards name="asset-type" size="sm" options={typeOptions} value={form.assetType} onChange={(value) => set("assetType", value)} labelledBy="asset-allocate-type-head" firstId="asset-allocate-assetType" />
          </DialogSection>
          <DialogSection id="asset-allocate-identity-head" step={2} done={["brand", "model", "assetCode", "serialNumber"].every((key) => form[key as keyof AssetForm].trim() && !errors[key as AssetField])}
            title={t(`${NS}.text_identity`, "Identity")} description={t(`${NS}.hint_asset_tag`, "The label on the asset; must be unique.")}>
            <DialogGrid columns={2}>
              <FilledField {...field("brand")} required label={t(`${NS}.field_brand`, "Brand")} maxLength={ASSET_LIMITS.brand} />
              <FilledField {...field("model")} required label={t(`${NS}.field_model`, "Model")} maxLength={ASSET_LIMITS.model} />
              <FilledField {...field("assetCode")} required label={t(`${NS}.field_asset_tag`, "Asset tag")} maxLength={ASSET_LIMITS.assetCode} />
              <FilledField {...field("serialNumber")} required label={t(`${NS}.field_serial`, "Serial number")} maxLength={ASSET_LIMITS.serialNumber} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="asset-allocate-value-head" step={3} done={!errors.value && !errors.currency} title={t(`${NS}.text_condition_value`, "Condition and value")}>
            <DialogGrid columns={3}>
              <Segmented name="asset-condition" legend={t(`${NS}.field_condition`, "Condition at issue")} value={form.condition} onChange={(value) => set("condition", value)}
                options={conditions.map((option) => ({ value: option.value, label: option.label }))} />
              <FilledField {...field("value")} type="number" min="0" step="0.01" inputMode="decimal" label={<>{t(`${NS}.field_value`, "Replacement value")} <OptionalMark>{t(`${NS}.hint_optional`, "Optional")}</OptionalMark></>} />
              <FilledField as="select" {...field("currency")} required={form.value.trim() !== ""} label={t(`${NS}.field_currency`, "Currency")}>
                <option value="">{t(`${NS}.choose`, "Choose…")}</option>
                {picklistOptions("PL_CURRENCY", t).map((option) => <option key={option.value} value={option.value.toUpperCase()}>{option.label}</option>)}
              </FilledField>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="asset-allocate-holder-head" step={4} done={holder !== null && !errors.issuedOn && !errors.reason}
            title={t(`${NS}.text_custody`, "Custody")} description={t(`${NS}.text_custody_hint`, "Leave the holder empty to keep the asset in store.")}>
            <EmployeePicker id="asset-allocate-holder" label={t(`${NS}.field_holder`, "Allocate to")} value={holder} onChange={(value) => { setHolder(value); setErrors((current) => ({ ...current, holder: undefined })); setServerError(null); }} />
            {holder ? (
              <DialogGrid columns={2}>
                <FilledField {...field("issuedOn")} type="date" required label={t(`${NS}.field_issued_on`, "Issued on")} hint={t(`${NS}.hint_issued_on`, "Cannot precede the employee's joining date.")} />
                <FilledField {...field("reason")} required label={t(`${NS}.field_reason`, "Reason")} maxLength={ASSET_LIMITS.reason} />
              </DialogGrid>
            ) : null}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

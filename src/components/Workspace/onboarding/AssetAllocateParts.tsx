"use client";

import { createElement } from "react";
import {
  Car, CardSim, Footprints, HardHat, IdCard, KeyRound, Laptop, Monitor, Package, PackageCheck, Shirt, Smartphone, UserCheck, Wrench, type LucideIcon,
} from "lucide-react";
import { CheckList, EmptyState, Eyebrow, FactList, Meter, PersonChip, Pill, Timeline, type CheckItem, type DialogHue, type Fact, type TimelineEntry } from "@/components/ui/dialog-kit";
import type { Translate } from "./api";
import { formatIsoDate, formatMinorAmount, toMinor, type AssetErrors, type AssetForm } from "./dialog-rules";
import type { EmployeeOption } from "./EmployeePicker";
import { picklistText } from "./picklistOptions";
import styles from "./OnboardingDialogs.module.css";

const NS = "components.Workspace.OnboardingView";

/** Icon per PL_ASSET_TYPE value; unknown values fall back to a parcel. */
const ASSET_TYPE_ICON: Readonly<Record<string, LucideIcon>> = {
  laptop: Laptop, desktop: Monitor, mobile_phone: Smartphone, sim_card: CardSim, access_card: IdCard, vehicle: Car,
  tool_kit: Wrench, safety_equipment: HardHat, uniform: Shirt, footwear: Footprints, locker_key: KeyRound, other: Package,
};
const HUES: readonly DialogHue[] = [1, 2, 3, 4, 5, 6, 7, 8];

/** The icon of an asset type, drawn at `size`. */
export function AssetTypeIcon({ value, size }: { value: string; size: number }) {
  return createElement(ASSET_TYPE_ICON[value] ?? Package, { size, "aria-hidden": true });
}

/** Icon component per asset type, for ChoiceCards options. */
export function assetTypeIcon(value: string): LucideIcon {
  return ASSET_TYPE_ICON[value] ?? Package;
}

/** A stable module hue per option position, so the type cards are colourful but never random. */
export function hueAt(index: number): DialogHue {
  return HUES[index % HUES.length] ?? 1;
}

/** The fields that must be filled before the asset can be saved (the holder adds two more). */
const REQUIRED: ReadonlyArray<keyof AssetForm> = ["brand", "model", "assetCode", "serialNumber"];

/**
 * Live summary for "Register and allocate an asset": the asset tag as it will be catalogued, who will hold it,
 * what the save does (register, then allocate) and the checks still open. Everything is built from the form.
 */
export function AssetAllocationSummary({ form, holder, errors, registered, t, locale }: {
  form: AssetForm;
  holder: EmployeeOption | null;
  errors: AssetErrors;
  registered: boolean;
  t: Translate;
  locale: string | undefined;
}) {
  const name = [form.brand.trim(), form.model.trim()].filter(Boolean).join(" ");
  const value = formatMinorAmount(toMinor(form.value), form.currency || null, locale);
  const required = holder ? [...REQUIRED, "reason" as const] : REQUIRED;
  const filled = required.filter((key) => form[key].trim() !== "" && !errors[key]).length;
  const notEntered = t(`${NS}.text_not_entered`, "Not entered yet");

  const facts: Fact[] = [
    { id: "tag", label: t(`${NS}.field_asset_tag`, "Asset tag"), value: form.assetCode.trim() || notEntered, tone: form.assetCode.trim() ? undefined : "muted" },
    { id: "serial", label: t(`${NS}.field_serial`, "Serial number"), value: form.serialNumber.trim() || notEntered, tone: form.serialNumber.trim() ? undefined : "muted" },
    { id: "value", label: t(`${NS}.field_value`, "Replacement value"), value: value ?? t(`${NS}.text_value_none`, "Not declared"), tone: value ? undefined : "muted" },
  ];
  const steps: TimelineEntry[] = [
    { id: "register", title: t(`${NS}.text_step_register`, "Catalogued in the asset register"), meta: registered ? t(`${NS}.text_step_done`, "Done") : t(`${NS}.text_step_on_save`, "On save"), state: registered ? "done" : "current", icon: Package },
    holder
      ? { id: "allocate", title: t(`${NS}.text_step_allocate`, "Handed to {name}", { name: holder.name }), meta: formatIsoDate(form.issuedOn, locale) ?? notEntered, state: "pending", icon: UserCheck }
      : { id: "store", title: t(`${NS}.text_step_store`, "Kept in store, ready to allocate"), state: "pending", icon: PackageCheck },
  ];
  const checks: CheckItem[] = [];
  if (errors.assetCode) checks.push({ id: "tag", severity: "block", text: errors.assetCode });
  if (errors.currency) checks.push({ id: "currency", severity: "block", text: errors.currency });
  checks.push({ id: "unique", severity: "info", text: t(`${NS}.hint_asset_tag`, "The label on the asset; must be unique.") });
  if (holder) checks.push({ id: "joining", severity: "info", text: t(`${NS}.hint_issued_on`, "Cannot precede the employee's joining date.") });
  if (registered) checks.push({ id: "retry", severity: "warn", text: t(`${NS}.text_retry_allocates`, "The asset is already registered; saving again only allocates it.") });

  return (
    <>
      <div className={styles.card} data-tone={holder ? "ok" : "info"}>
        <div className={styles.cardTop}>
          <span className={styles.cardIcon} aria-hidden="true"><AssetTypeIcon value={form.assetType} size={22} /></span>
          <div className={styles.cardHeading}>
            <p className={styles.cardEyebrow}>{picklistText("PL_ASSET_TYPE", form.assetType, t)}</p>
            <p className={styles.cardTitle} data-empty={!name || undefined} title={name || undefined}>{name || t(`${NS}.text_brand_model`, "Brand and model")}</p>
          </div>
        </div>
        <div className={styles.cardPills}>
          <Pill tone="neutral">{picklistText("PL_ASSET_CONDITION", form.condition, t)}</Pill>
          <Pill tone={holder ? "ok" : "info"}>{holder ? t(`${NS}.asset_status_allocated`, "Allocated") : t(`${NS}.asset_status_available`, "Available")}</Pill>
        </div>
        <FactList items={facts} label={t(`${NS}.text_asset_details`, "Asset details")} />
      </div>

      <Eyebrow>{t(`${NS}.text_custody`, "Custody")}</Eyebrow>
      {holder ? (
        <PersonChip label={t(`${NS}.field_holder`, "Allocate to")} name={holder.name} meta={[holder.employeeCode, holder.designation, holder.department]} locale={locale} tone="ok" />
      ) : (
        <EmptyState icon={PackageCheck} tone="info" title={t(`${NS}.text_store_title`, "Stays in store")}
          body={t(`${NS}.text_store_body`, "Pick an employee to hand the asset over now, or allocate it later from the register.")} />
      )}

      <Timeline items={steps} label={t(`${NS}.text_what_happens`, "What happens on save")} />

      <Eyebrow>{t(`${NS}.text_completeness`, "Details entered")}</Eyebrow>
      <Meter value={filled / required.length} label={t(`${NS}.text_completeness`, "Details entered")}
        valueText={t(`${NS}.text_completeness_value`, "{done} of {total} required details", { done: filled, total: required.length })} tone={filled === required.length ? "ok" : undefined} />
      <p className={styles.certLine}>{t(`${NS}.text_completeness_value`, "{done} of {total} required details", { done: filled, total: required.length })}</p>
      <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} />
    </>
  );
}

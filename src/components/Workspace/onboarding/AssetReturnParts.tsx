"use client";

import { Ban, CircleCheck, CircleX, PackageCheck, ReceiptText, TriangleAlert, UserMinus } from "lucide-react";
import { CheckList, FactList, PersonChip, Pill, StatTiles, Timeline, type CheckItem, type Choice, type Fact, type TimelineEntry } from "@/components/ui/dialog-kit";
import type { Translate } from "./api";
import type { AssetRow } from "./AssetsTab";
import { AssetTypeIcon } from "./AssetAllocateParts";
import { RECOVERABLE_CONDITIONS, daysBetween, formatIsoDate, formatMinorAmount, toMinor, type ReturnErrors } from "./dialog-rules";
import { picklistOptions, picklistText } from "./picklistOptions";
import styles from "./OnboardingDialogs.module.css";

const NS = "components.Workspace.OnboardingView";

/** Tone and icon per PL_ASSET_RETURN_CONDITION value: good is fine, damaged needs recovery, lost or missing is serious. */
const CONDITION_LOOK: Readonly<Record<string, Pick<Choice<string>, "tone" | "icon">>> = {
  good: { tone: "ok", icon: CircleCheck },
  damaged: { tone: "warn", icon: TriangleAlert },
  lost: { tone: "danger", icon: CircleX },
  not_returned: { tone: "danger", icon: Ban },
};

export function returnConditionChoices(t: Translate): Array<Choice<string>> {
  return picklistOptions("PL_ASSET_RETURN_CONDITION", t).map((option) => ({
    value: option.value,
    label: option.label,
    ...(CONDITION_LOOK[option.value] ?? { tone: "neutral" as const }),
    description: RECOVERABLE_CONDITIONS.has(option.value) ? t(`${NS}.text_condition_recovery`, "Recovery on settlement") : undefined,
  }));
}

/** The asset being returned, how long it was held, and what recording the return does. */
export function AssetReturnSummary({ asset, condition, returnedOn, recovery, errors, t, locale }: {
  asset: AssetRow;
  condition: string;
  returnedOn: string;
  recovery: string;
  errors: ReturnErrors;
  t: Translate;
  locale: string | undefined;
}) {
  const recoverable = RECOVERABLE_CONDITIONS.has(condition);
  const held = daysBetween(asset.issued_on, returnedOn);
  const issued = formatIsoDate(asset.issued_on, locale);
  const returned = formatIsoDate(returnedOn, locale);
  const recoveryText = recoverable ? formatMinorAmount(toMinor(recovery), null, locale) : null;
  const notAvailable = t(`${NS}.text_not_recorded`, "Not recorded");

  const facts: Fact[] = [
    { id: "tag", label: t(`${NS}.field_asset_tag`, "Asset tag"), value: asset.asset_code },
    { id: "serial", label: t(`${NS}.field_serial`, "Serial number"), value: asset.serial || notAvailable, tone: asset.serial ? undefined : "muted" },
    { id: "issued", label: t(`${NS}.field_issued_on`, "Issued on"), value: issued ?? notAvailable, tone: issued ? undefined : "muted" },
  ];
  const steps: TimelineEntry[] = [
    { id: "issued", title: t(`${NS}.text_step_issued`, "Issued"), meta: issued ?? notAvailable, state: "done", icon: PackageCheck },
    { id: "return", title: t(`${NS}.text_step_return`, "Custody ends · {condition}", { condition: picklistText("PL_ASSET_RETURN_CONDITION", condition, t) }), meta: returned ?? notAvailable, state: errors.returnedOn ? "rejected" : "current", icon: UserMinus },
  ];
  if (recoverable) {
    steps.push({ id: "recovery", title: t(`${NS}.text_step_recovery`, "Recovery line on full and final settlement"), meta: recoveryText ?? t(`${NS}.text_not_entered`, "Not entered yet"), state: "pending", icon: ReceiptText });
  }
  const checks: CheckItem[] = [];
  if (errors.returnedOn) checks.push({ id: "date", severity: "block", text: errors.returnedOn });
  if (errors.recovery) checks.push({ id: "recovery", severity: "block", text: errors.recovery });
  if (recoverable) checks.push({ id: "fnf", severity: "warn", text: t(`${NS}.hint_recovery`, "Raised as a recovery line on full and final settlement.") });
  checks.push({ id: "clearance", severity: "info", text: t(`${NS}.text_return_clearance`, "The return is audited and counts towards exit clearance.") });

  return (
    <>
      <div className={styles.card} data-tone={CONDITION_LOOK[condition]?.tone ?? "info"}>
        <div className={styles.cardTop}>
          <span className={styles.cardIcon} aria-hidden="true"><AssetTypeIcon value={asset.asset_type} size={22} /></span>
          <div className={styles.cardHeading}>
            <p className={styles.cardEyebrow}>{picklistText("PL_ASSET_TYPE", asset.asset_type, t)}</p>
            <p className={styles.cardTitle} title={asset.description}>{asset.description}</p>
          </div>
        </div>
        <div className={styles.cardPills}>
          <Pill tone={CONDITION_LOOK[condition]?.tone ?? "neutral"}>{picklistText("PL_ASSET_RETURN_CONDITION", condition, t)}</Pill>
        </div>
        <FactList items={facts} label={t(`${NS}.text_asset_details`, "Asset details")} />
      </div>
      {asset.holder_name ? (
        <PersonChip label={t(`${NS}.col_holder`, "Assigned to")} name={asset.holder_name} meta={[asset.holder_code]} locale={locale} />
      ) : null}
      <StatTiles items={[
        { id: "held", label: t(`${NS}.text_days_held`, "Held for"), value: held === null || held < 0 ? notAvailable : t(`${NS}.text_days_count`, "{count, plural, one {# day} other {# days}}", { count: held }) },
        { id: "recovery", label: t(`${NS}.field_recovery`, "Recovery amount"), value: recoverable ? recoveryText ?? t(`${NS}.text_not_entered`, "Not entered yet") : t(`${NS}.text_recovery_none`, "None"), tone: recoverable ? "warn" : undefined },
      ]} />
      <Timeline items={steps} label={t(`${NS}.text_what_happens`, "What happens on save")} />
      <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} />
    </>
  );
}

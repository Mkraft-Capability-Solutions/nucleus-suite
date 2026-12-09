"use client";

import { createElement } from "react";
import { Award, BadgeCheck, HardHat, HeartHandshake, Lightbulb, Medal, Star, Trophy, UsersRound, Zap, type LucideIcon } from "lucide-react";
import { CheckList, Eyebrow, Meter, PersonChip, Pill, StatTiles, type CheckItem, type Choice } from "@/components/ui/dialog-kit";
import type { Translate } from "./api";
import { hueAt } from "./AssetAllocateParts";
import { formatIsoDate, formatMinorAmount, toMinor, type NominationErrors } from "./dialog-rules";
import type { EmployeeOption } from "./EmployeePicker";
import { picklistOptions, picklistText } from "./picklistOptions";
import type { Programme } from "./RecognitionTab";
import styles from "./OnboardingDialogs.module.css";

const NS = "components.Workspace.OnboardingView";

/** Icon per PL_AWARD_CATEGORY value. */
const CATEGORY_ICON: Readonly<Record<string, LucideIcon>> = {
  star_performer: Star, safety_champion: HardHat, quality_champion: BadgeCheck, innovation: Lightbulb,
  long_service: Medal, team_award: UsersRound, customer_delight: HeartHandshake, spot_award: Zap,
};

export function categoryChoices(t: Translate): Array<Choice<string>> {
  return picklistOptions("PL_AWARD_CATEGORY", t).map((option, index) => ({ value: option.value, label: option.label, icon: CATEGORY_ICON[option.value] ?? Award, hue: hueAt(index) }));
}

export function programmeChoices(programmes: readonly Programme[], t: Translate, formatMoney: (minor: number, currency: string) => string): Array<Choice<string>> {
  return programmes.map((programme, index) => ({
    value: programme.id,
    label: programme.name,
    icon: Trophy,
    hue: hueAt(index + 2),
    meta: programme.awardCeilingMinor !== null
      ? t(`${NS}.hint_ceiling`, "Up to {max} for this programme.", { max: formatMoney(programme.awardCeilingMinor, programme.currency) })
      : t(`${NS}.text_no_ceiling_short`, "No award ceiling"),
  }));
}

/** Certificate-style preview of the nomination, built only from what has been entered. */
export function AwardSummary({ nominee, programme, category, period, amount, citation, citationMinimum, errors, t, locale }: {
  nominee: EmployeeOption | null;
  programme: Programme | null;
  category: string;
  period: [string, string];
  amount: string;
  citation: string;
  citationMinimum: number;
  errors: NominationErrors;
  t: Translate;
  locale: string | undefined;
}) {
  const from = formatIsoDate(period[0], locale);
  const to = formatIsoDate(period[1], locale);
  const money = programme ? formatMinorAmount(toMinor(amount), programme.currency, locale) : null;
  const length = citation.trim().length;
  const checks: CheckItem[] = [];
  if (errors.period) checks.push({ id: "period", severity: "block", text: errors.period });
  if (errors.amount) checks.push({ id: "amount", severity: "block", text: errors.amount });
  checks.push({ id: "committee", severity: "info", text: t(`${NS}.award_subtitle`, "The committee approves the nomination before it is published or paid.") });
  checks.push({ id: "self", severity: "info", text: t(`${NS}.text_award_server_rules`, "Self-nomination, an inactive nominee or a closed nomination window is refused on submit.") });

  return (
    <>
      <div className={styles.certificate}>
        <span className={styles.medal} aria-hidden="true">{createElement(CATEGORY_ICON[category] ?? Award, { size: 26 })}</span>
        <Pill tone="warn">{picklistText("PL_AWARD_CATEGORY", category, t)}</Pill>
        <p className={styles.certName} data-empty={!nominee || undefined} title={nominee?.name}>{nominee?.name ?? t(`${NS}.text_nominee_pending`, "Nominee not chosen")}</p>
        <p className={styles.certLine}>{programme?.name ?? t(`${NS}.text_programme_pending`, "Programme not chosen")}</p>
        <p className={styles.certLine}>{from && to ? t(`${NS}.text_period_range`, "{from} – {to}", { from, to }) : t(`${NS}.text_not_entered`, "Not entered yet")}</p>
        <p className={styles.quote} data-empty={length === 0 || undefined} title={length > 0 ? citation.trim() : undefined}>
          {length > 0 ? citation.trim() : t(`${NS}.text_citation_pending`, "The citation prints here.")}
        </p>
      </div>
      {nominee ? <PersonChip label={t(`${NS}.field_nominee`, "Nominee")} name={nominee.name} meta={[nominee.employeeCode, nominee.designation, nominee.department]} locale={locale} /> : null}
      <StatTiles items={[
        { id: "amount", label: t(`${NS}.field_award_amount`, "Award amount"), value: money ?? t(`${NS}.text_non_monetary`, "Non-monetary"), tone: money ? "ok" : undefined },
        { id: "ceiling", label: t(`${NS}.text_ceiling`, "Ceiling"), value: programme?.awardCeilingMinor != null ? formatMinorAmount(programme.awardCeilingMinor, programme.currency, locale) : t(`${NS}.text_no_ceiling_short`, "No award ceiling") },
      ]} />
      <Eyebrow>{t(`${NS}.field_citation`, "Citation")}</Eyebrow>
      <Meter value={citationMinimum > 0 ? length / citationMinimum : 1} label={t(`${NS}.field_citation`, "Citation")} tone={length >= citationMinimum ? "ok" : "warn"}
        valueText={t(`${NS}.hint_citation`, "{count} of at least {min} characters.", { count: length, min: citationMinimum })} />
      <p className={styles.certLine}>{t(`${NS}.hint_citation`, "{count} of at least {min} characters.", { count: length, min: citationMinimum })}</p>
      <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} />
    </>
  );
}

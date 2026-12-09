"use client";

import { FLAG_RULE_BY_KEY, type FlagRule, type FlagRuleKey } from "@/lib/employee-flags";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./RulesDialog.module.css";

export const FLAGS_NS = "modules.CoreHr.Flags";
const MAX_RULE_DAYS = 730;

export type FlagsTranslate = (namespace: string, key: string, params?: Record<string, string | number>) => string;

/** One rule's sentence: "Warning 90 days before · alert 30 days before · …" (or "Off"). */
export function ruleSummary(t: FlagsTranslate, rule: FlagRule): string {
  if (!rule.enabled) return t(FLAGS_NS, "off");
  const definition = FLAG_RULE_BY_KEY[rule.key];
  const setting = definition.setting ? ` · ${t(FLAGS_NS, `rule_${rule.key}_setting`)} ${rule.settings[definition.setting.key]} ${t(FLAGS_NS, `unit_${definition.setting.unit}`)}` : "";
  const alert = rule.alertDays === 0 ? t(FLAGS_NS, "alert_when_due") : t(FLAGS_NS, "alert_days_before", { count: rule.alertDays });
  return `${t(FLAGS_NS, "warning_days_before", { count: rule.warningDays })} · ${alert}${setting}`;
}

const whole = (value: string) => (value === "" ? 0 : Math.max(0, Math.round(Number(value))));

/** One rule: on/off switch, warning and alert windows, and the rule's own setting when it has one. */
export function RuleCard({ t, rule, canManage, onChange }: { t: FlagsTranslate; rule: FlagRule; canManage: boolean; onChange: (key: FlagRuleKey, change: Partial<FlagRule>) => void }) {
  const definition = FLAG_RULE_BY_KEY[rule.key];
  const setting = definition.setting;
  const bad = rule.alertDays > rule.warningDays;
  const label = t(FLAGS_NS, `rule_${rule.key}_label`);
  return (
    <section className={styles.rule} data-off={!rule.enabled || undefined} data-invalid={bad || undefined} aria-labelledby={`rule-${rule.key}`}>
      <div className={styles.ruleHead}>
        <div>
          <h3 id={`rule-${rule.key}`} className={styles.ruleTitle}>{label}</h3>
          <p className={styles.ruleText}>{t(FLAGS_NS, `rule_${rule.key}_desc`)}</p>
          <p className={styles.ruleSource}>{t(FLAGS_NS, "rule_from", { source: t(FLAGS_NS, `rule_${rule.key}_source`) })}</p>
        </div>
        <label className={styles.switch}>
          <input type="checkbox" role="switch" checked={rule.enabled} disabled={!canManage} onChange={(event) => onChange(rule.key, { enabled: event.target.checked })} aria-label={t(FLAGS_NS, "rule_on_aria", { name: label })} />
          <span>{t(FLAGS_NS, rule.enabled ? "on" : "off")}</span>
        </label>
      </div>
      <div className={styles.fields}>
        <FilledField id={`rule-${rule.key}-warning`} type="number" min={0} max={MAX_RULE_DAYS} value={rule.warningDays} disabled={!canManage || !rule.enabled}
          label={<><span className={styles.dot} data-tone="warning" aria-hidden="true" />{t(FLAGS_NS, "warning_from")}</>} endAdornment={<span className={styles.unit}>{t(FLAGS_NS, "days_before")}</span>}
          onChange={(event) => onChange(rule.key, { warningDays: whole(event.target.value) })} />
        <FilledField id={`rule-${rule.key}-alert`} type="number" min={0} max={MAX_RULE_DAYS} value={rule.alertDays} disabled={!canManage || !rule.enabled}
          error={bad ? t(FLAGS_NS, "alert_before_warning") : undefined}
          label={<><span className={styles.dot} data-tone="alert" aria-hidden="true" />{t(FLAGS_NS, "alert_from")}</>} endAdornment={<span className={styles.unit}>{t(FLAGS_NS, "days_before")}</span>}
          onChange={(event) => onChange(rule.key, { alertDays: whole(event.target.value) })} />
        {setting && (
          <FilledField id={`rule-${rule.key}-setting`} type="number" min={setting.min} max={setting.max} value={rule.settings[setting.key] ?? ""} disabled={!canManage || !rule.enabled}
            label={t(FLAGS_NS, `rule_${rule.key}_setting`)} endAdornment={<span className={styles.unit}>{t(FLAGS_NS, `unit_${setting.unit}`)}</span>}
            onChange={(event) => onChange(rule.key, { settings: { [setting.key]: Math.min(setting.max, Math.max(setting.min, whole(event.target.value))) } })} />
        )}
      </div>
      {rule.key === "medical_exam_due" && <p className={styles.ruleNote}>{t(FLAGS_NS, "medical_note")}</p>}
      <p className={styles.ruleNote}>{ruleSummary(t, rule)}</p>
    </section>
  );
}

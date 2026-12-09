"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Check, Equal, FolderKanban, Globe, Lock, Siren, Users, type LucideIcon } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { initials, type Choice, type DialogTone } from "@/components/ui/dialog-kit";
import { ApiError, employeeLabel, errorMessage, sendJson, useSubmitKey, type Employee, type Translate } from "../workspaceHttp";
import { PROJECT_ACCENTS, PROJECT_VISIBILITIES, TASK_PRIORITIES, type Accent } from "./types";
import styles from "./ProjectForms.module.css";

export const NS = "components.Workspace.ProjectView";

/** Form state, field errors and the POST with one Idempotency-Key per logical submit (reused on retry). */
export function useProjectForm<T extends Record<string, unknown>>(initial: T) {
  const [form, setForm] = useState<T>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = useSubmitKey();
  const update = <K extends keyof T>(name: K, value: T[K]) => { setForm((c) => ({ ...c, [name]: value })); setErrors({}); setFormError(null); key.reset(); };
  const run = async (url: string, body: unknown, fallback: string, done: () => void, focusFirst: (fields: Record<string, string>) => void) => {
    setBusy(true);
    setFormError(null);
    try {
      await sendJson(url, { method: "POST", body, idempotencyKey: key.current() }, fallback);
      key.reset();
      done();
    } catch (error) {
      setFormError(errorMessage(error, fallback));
      if (error instanceof ApiError) { setErrors(error.fields); focusFirst(error.fields); }
    } finally {
      setBusy(false);
    }
  };
  return { form, update, errors, setErrors, formError, busy, run };
}

/** CSS class that sets --accent / --accent-wash for a project accent. */
export function accentClass(accent: string): string {
  return styles[`accent_${accent.replace("-", "_")}`] ?? styles.accent_signal ?? "";
}

export function accentLabel(accent: string, t: Translate): string {
  return t(`${NS}.accent_${accent.replace("-", "_")}`, accent);
}

const VISIBILITY_ICON: Record<(typeof PROJECT_VISIBILITIES)[number], LucideIcon> = { team: Users, all: Globe, private: Lock };
const VISIBILITY_TONE: Record<(typeof PROJECT_VISIBILITIES)[number], DialogTone> = { team: "info", all: "ok", private: "warn" };

export function visibilityLabel(value: string, t: Translate): string {
  return t(`${NS}.visibility_${value}`, value === "team" ? "Team and assigned contributors" : value === "all" ? "Public (all employees)" : "Confidential (creator and administrators)");
}

export function visibilityChoices(t: Translate): Array<Choice<string>> {
  const description: Record<(typeof PROJECT_VISIBILITIES)[number], string> = {
    team: t(`${NS}.visibility_team_hint`, "Pod members and anyone assigned a task see it."),
    all: t(`${NS}.visibility_all_hint`, "Every employee can open the project."),
    private: t(`${NS}.visibility_private_hint`, "Only you and administrators see it."),
  };
  return PROJECT_VISIBILITIES.map((value) => ({ value, label: visibilityLabel(value, t), description: description[value], icon: VISIBILITY_ICON[value], tone: VISIBILITY_TONE[value] }));
}

const PRIORITY_LOOK: Record<(typeof TASK_PRIORITIES)[number], { tone: DialogTone; icon: LucideIcon }> = {
  urgent: { tone: "danger", icon: Siren }, high: { tone: "warn", icon: ArrowUp }, medium: { tone: "info", icon: Equal }, low: { tone: "neutral", icon: ArrowDown },
};

export function priorityTone(priority: string): DialogTone {
  return PRIORITY_LOOK[priority as (typeof TASK_PRIORITIES)[number]]?.tone ?? "neutral";
}

export function priorityChoices(t: Translate): Array<Choice<string>> {
  return TASK_PRIORITIES.map((value) => ({ value, label: t(`${NS}.priority_${value}`, value), ...PRIORITY_LOOK[value] }));
}

export function AccentSwatches({ value, onChange, t }: { value: string; onChange: (accent: Accent) => void; t: Translate }) {
  return (
    <fieldset className={styles.swatches}>
      <legend className={styles.legend}>{t(`${NS}.text_theme_accent`, "Theme accent")}</legend>
      {PROJECT_ACCENTS.map((accent) => (
        <button key={accent} type="button" className={`${styles.swatch} ${accentClass(accent)}`} aria-pressed={value === accent} title={accentLabel(accent, t)}
          aria-label={accentLabel(accent, t)} onClick={() => onChange(accent)}>
          {value === accent ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : null}
        </button>
      ))}
    </fieldset>
  );
}

/** Searchable pod member picker over the loaded people list; selected members are toggle buttons. */
export function MemberPicker({ people, selected, onToggle, locale, t }: { people: Employee[]; selected: string[]; onToggle: (id: string) => void; locale: string | undefined; t: Translate }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase(locale || undefined);
  const shown = needle ? people.filter((person) => `${employeeLabel(person)} ${person.designation ?? ""}`.toLocaleLowerCase(locale || undefined).includes(needle)) : people;
  if (people.length === 0) return <p className={styles.previewText}>{t(`${NS}.text_people_unavailable`, "The employee directory could not be loaded or is empty.")}</p>;
  return (
    <>
      <FilledField id="pv-proj-member-search" type="search" label={t(`${NS}.text_member_search`, "Find people")} value={query} onChange={(event) => setQuery(event.target.value)}
        hint={t(`${NS}.text_member_search_hint`, "Search by name, employee code or designation.")} />
      <div className={styles.members} role="group" aria-label={t(`${NS}.text_pod_members`, "Initial pod members")}>
        {shown.map((person) => {
          const on = selected.includes(person.id);
          const name = [person.firstName, person.lastName].filter(Boolean).join(" ") || employeeLabel(person);
          const meta = [person.employeeCode, person.designation].filter(Boolean).join(" · ");
          return (
            <button key={person.id} type="button" aria-pressed={on} className={styles.member} onClick={() => onToggle(person.id)} title={employeeLabel(person)}>
              <span className={styles.memberAvatar} aria-hidden="true">{on ? <Check size={14} strokeWidth={3} /> : initials(name, locale)}</span>
              <span className={styles.memberText}>
                <span className={styles.memberName}>{name}</span>
                {meta ? <span className={styles.memberMeta}>{meta}</span> : null}
              </span>
            </button>
          );
        })}
        {shown.length === 0 ? <p className={styles.previewText}>{t(`${NS}.text_member_none_found`, "No one matches this search.")}</p> : null}
      </div>
    </>
  );
}

/** The card header used by both previews: accent tile, eyebrow and title. */
export function PreviewHead({ eyebrow, title, placeholder, icon: Icon = FolderKanban }: { eyebrow: string; title: string; placeholder: string; icon?: LucideIcon }) {
  return (
    <div className={styles.previewTop}>
      <span className={styles.previewIcon} aria-hidden="true"><Icon size={20} /></span>
      <div className={styles.previewHeading}>
        <p className={styles.previewEyebrow} title={eyebrow}>{eyebrow}</p>
        <p className={styles.previewTitle} data-empty={!title || undefined}>{title || placeholder}</p>
      </div>
    </div>
  );
}

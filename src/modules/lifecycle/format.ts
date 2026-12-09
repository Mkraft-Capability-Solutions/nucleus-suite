/** Pure helpers for the redesigned onboarding & exit module (unit-tested in lifecycle.test.ts). No display text lives here: states are keys the screens translate. */

import type { Tone } from "@/design/redesign/ui";
import { missingText } from "@/lib/display/missing";

/** The standard checklist the API creates on first use; chosen when the organisation has no checklist of its own. */
export const DEFAULT_TEMPLATE_CODE = "DAY1-STD";
/** Checklist limits that mirror the API's template schema. */
export const TEMPLATE_CODE_MAX = 40;
export const TEMPLATE_NAME_MAX = 200;
export const TEMPLATE_TITLE_MAX = 200;
export const TEMPLATE_TASKS_MAX = 30;
export const TEMPLATE_KEY_MAX = 60;
/** A waiver must be explained well enough for the audit trail. */
export const WAIVE_REASON_MIN = 20;
export const WAIVE_REASON_MAX = 500;
export const EXIT_REASON_MAX = 300;
/** Look-ahead window for "joining soon" and "leaving soon". */
export const UPCOMING_DAYS = 30;

const MS_PER_DAY = 86_400_000;

/** A date as text in the user's locale; the empty placeholder when there is none. */
export function dateLabel(locale: string, value: string | null | undefined): string {
  if (!value) return missingText(locale);
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

/** Today as YYYY-MM-DD (local calendar day). */
export function todayIso(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** First and last day of the month containing `now`, as YYYY-MM-DD. */
export function monthBounds(now = new Date()): { from: string; to: string } {
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const prefix = todayIso(now).slice(0, 7);
  return { from: `${prefix}-01`, to: `${prefix}-${String(last).padStart(2, "0")}` };
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);
}

type JoinerLike = { status: string; total: number; done: number; tasks: Array<{ required: boolean; status: string }> };
export type JoinerKey = "ready" | "in_progress" | "not_started" | "no_steps" | "completed";

/** Where a joiner stands: ready once every required step is done (or the onboarding is marked completed). */
export function joinerState(joiner: JoinerLike): { key: JoinerKey; tone: Tone } {
  if (joiner.status.toLowerCase() === "completed") return { key: "completed", tone: "success" };
  if (joiner.total === 0) return { key: "no_steps", tone: "neutral" };
  if (joiner.tasks.filter((task) => task.required).every((task) => task.status === "done")) return { key: "ready", tone: "success" };
  if (joiner.done === 0) return { key: "not_started", tone: "warning" };
  return { key: "in_progress", tone: "info" };
}

/** True while the joiner still has work before day one. */
export const isOpenJoiner = (joiner: JoinerLike): boolean => {
  const key = joinerState(joiner).key;
  return key !== "ready" && key !== "completed";
};

export function progress(joiner: { total: number; done: number }): number {
  return joiner.total > 0 ? Math.round((joiner.done / joiner.total) * 100) : 0;
}

export type ExitKey = "settled" | "ready" | "pending" | "in_progress";

/** An exit case's standing, from its clearance items and its own status. */
export function exitState(args: { settledCase: boolean; items: number; settled: number; blockingOpen: number }): { key: ExitKey; tone: Tone; canSettle: boolean } {
  if (args.settledCase) return { key: "settled", tone: "success", canSettle: false };
  if (args.items > 0 && args.settled === args.items) return { key: "ready", tone: "info", canSettle: true };
  if (args.blockingOpen > 0) return { key: "pending", tone: "warning", canSettle: false };
  return { key: "in_progress", tone: "warning", canSettle: false };
}

/** Days from today to a date (negative when it has passed); null when there is no date. */
export function daysUntil(date: string | null | undefined, today = todayIso()): number | null {
  if (!date) return null;
  const target = Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
  const now = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(target) || !Number.isFinite(now)) return null;
  return Math.round((target - now) / MS_PER_DAY);
}

/** A template task key from its title ("Laptop and access card" → "laptop-and-access-card"). */
export function taskKey(title: string): string {
  return title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, TEMPLATE_KEY_MAX) || "step";
}

/* ------------------------------------------------------------------ */
/* Validation: each rule returns a locale key (under Forms), never text */
/* ------------------------------------------------------------------ */

export type ExitInput = { employeeId: string; lastWorkingDate: string; reason: string };

export function validateExit(input: ExitInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!input.employeeId) errors.employee = "err_employee";
  if (!input.lastWorkingDate) errors.date = "err_last_day";
  if (!input.reason.trim()) errors.reason = "err_reason";
  return errors;
}

export type TemplateDraft = { code: string; name: string; tasks: Array<{ title: string }> };

/** Step 1 of the checklist editor: code (new checklists only) and name. */
export function validateTemplateDetails(draft: Pick<TemplateDraft, "code" | "name">, isNew: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (isNew && !draft.code.trim()) errors.code = "err_code";
  if (!draft.name.trim()) errors.name = "err_name";
  return errors;
}

/** Step 2: at least one step, every step titled. */
export function validateTemplateSteps(tasks: Array<{ title: string; owner?: string }>): Record<string, string> {
  if (tasks.length === 0) return { tasks: "err_no_steps" };
  if (tasks.some((task) => !task.title.trim())) return { tasks: "err_step_title" };
  if (tasks.some((task) => task.owner !== undefined && !task.owner.trim())) return { tasks: "err_step_owner" };
  return {};
}

/** Keys must be unique within a checklist; steps without one take it from their title. */
export function withUniqueKeys<T extends { key: string; title: string }>(tasks: T[]): T[] {
  const seen = new Set<string>();
  return tasks.map((task) => {
    let key = task.key || taskKey(task.title);
    while (seen.has(key)) key = `${key}-2`;
    seen.add(key);
    return { ...task, key, title: task.title.trim() };
  });
}

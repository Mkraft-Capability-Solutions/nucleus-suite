"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, Save, X } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { getData, localToday, newIdempotencyKey, sendJson, type FieldIssue, type Translate } from "./onboarding/api";
import type { EmployeeOption } from "./onboarding/EmployeePicker";
import StateNote from "./onboarding/StateNote";
import { FIELD_BY_KEY, initialRows, initialValues, SECTIONS, type FormValues, type Row, type RowGroupId, type Rows, type Scalar } from "./employee-wizard/fields";
import { WIZARD_NS, type ReferenceOptions } from "./employee-wizard/FieldControl";
import { buildPersonPayload, fromRecord, type PersonRecord } from "./employee-wizard/payload";
import { extractResume } from "@/lib/resume/extract";
import { applyResume, type ResumeApplyResult } from "./employee-wizard/resumeMap";
import ResumePanel, { EMPTY_RESUME_SOURCE, type ResumeSource } from "./employee-wizard/ResumePanel";
import ResumeSummary from "./employee-wizard/ResumeSummary";
import PreviewCard from "./employee-wizard/PreviewCard";
import ProgressRing from "./employee-wizard/ProgressRing";
import NextFieldButton from "./employee-wizard/NextFieldButton";
import { groupMeta, pctStyle } from "./employee-wizard/sectionMeta";
import { clearDraft, loadDraft, saveDraft, type Draft } from "./employee-wizard/draft";
import ReviewStep, { issuesBySection } from "./employee-wizard/ReviewStep";
import WizardStepper, { type StepperItem } from "./employee-wizard/WizardStepper";
import { formStatus, isRequired, rowErrors } from "./employee-wizard/validation";
import { FIRST_GROUP_ID, WIZARD_GROUPS, groupOfSection, type GroupId } from "./employee-wizard/steps";
import styles from "./EmployeeCreationWizard.module.css";
import { userErrorMessage } from "@/lib/errors/user-message";
import { CHANGE_REASON_MIN_LENGTH } from "@/lib/employee-master/contract";

/**
 * FRM-PPL-01 employee wizard, in the three steps of the approved design:
 * 1 resume (optional, read on the device: paste, PDF, Word, image), 2 review what still needs the user
 * (four group pages: personal, employment and placement, pay and statutory, background), 3 submit.
 * Layout: vertical progress rail, the active page, and a live preview of the employee.
 * Create saves with POST /api/v1/people, edit loads with GET and saves with PATCH
 * /api/v1/people/{id}. `onSave` is called only after the server has accepted the write.
 */

type Step = 1 | 2 | 3;

export type SavedEmployee = {
  id: string;
  dbId: string;
  persisted: true;
  name: string;
  role: string;
  dept: string;
  location: string;
  status: string;
  manager: string | null;
  mobile: string;
  details: Record<string, unknown>;
};

type Props = {
  isOpen: boolean;
  onClose: () => void;
  onSave?: (employee: SavedEmployee) => void;
  mode?: "create" | "edit";
  initialData?: { id?: string; dbId?: string } | null;
  existingEmployees?: unknown[];
};

type ReferencePayload = {
  departments: Array<{ name: string; code: string | null }>;
  locations: Array<{ code: string; name: string; city: string | null }>;
  shifts: Array<{ code: string; name: string }>;
};

type Saved = { id: string; employeeCode?: string; employee_code?: string };

const EMPTY_REFERENCE: ReferenceOptions = { departments: [], locations: [], shifts: [], loaded: false };
/** Keys whose value is composed into the legal name when that is still empty. */
const NAME_KEYS = new Set(["firstName", "middleName", "lastName"]);

function dateText(iso: string, locale: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)));
}

export default function EmployeeCreationWizard({ isOpen, onClose, onSave, mode = "create", initialData = null }: Props) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as Translate;
  const k = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${WIZARD_NS}.${key}`, fallback, params);
  const today = useMemo(() => localToday(), []);

  const [step, setStep] = useState<Step>(mode === "edit" ? 2 : 1);
  const [values, setValues] = useState<FormValues>(() => initialValues(today));
  const [rows, setRows] = useState<Rows>(() => initialRows());
  const [manager, setManager] = useState<EmployeeOption | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [fromResume, setFromResume] = useState<Record<string, boolean>>({});
  const [activeGroup, setActiveGroup] = useState<GroupId>(FIRST_GROUP_ID);
  const [confirmClose, setConfirmClose] = useState(false);
  // Unsaved-changes guard: the form is dirty once its content differs from the snapshot taken when it opened or
  // when the record finished loading.
  const baselineRef = useRef<string | null>(null);
  const snapshot = JSON.stringify({ values, rows, manager: manager?.id ?? null });
  const [focusRequest, setFocusRequest] = useState<{ key: string; section: string; tick: number } | null>(null);
  const [reference, setReference] = useState<ReferenceOptions>(EMPTY_REFERENCE);
  const [referenceError, setReferenceError] = useState("");
  const [record, setRecord] = useState<{ status: "idle" | "loading" | "ready" | "error"; id: string; message: string }>({ status: mode === "edit" ? "loading" : "idle", id: "", message: "" });
  const [resume, setResume] = useState<{ result: ResumeApplyResult; extras: Record<string, string> } | null>(null);
  const [resumeRows, setResumeRows] = useState<Partial<Record<RowGroupId, number>>>({});
  const [resumeSource, setResumeSource] = useState<ResumeSource>(EMPTY_RESUME_SOURCE);
  const [draft, setDraft] = useState<{ offer: Draft | null; savedAt: string; failed: boolean }>(() => ({
    offer: mode === "create" && typeof window !== "undefined" ? loadDraft() : null, savedAt: "", failed: false,
  }));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; issues: FieldIssue[] } | null>(null);
  const idempotencyKey = useRef<string>(newIdempotencyKey());
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const handledFocus = useRef(0);

  const editRef = initialData?.dbId || initialData?.id || "";

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    getData<ReferencePayload>("/api/v1/onboarding/form-reference", t(`${WIZARD_NS}.reference_failed`, "Departments, locations and shifts could not be loaded."), controller.signal)
      .then((data) => setReference({
        departments: data.departments.map((d) => ({ value: d.name, label: d.name })),
        locations: data.locations.map((l) => ({ value: l.name, label: l.city ? `${l.name} (${l.city})` : l.name })),
        shifts: data.shifts.map((s) => ({ value: s.code, label: s.name })),
        loaded: true,
      }))
      .catch((error: unknown) => { if (!controller.signal.aborted) setReferenceError(userErrorMessage(error)); });
    return () => controller.abort();
  }, [isOpen, t]);

  const fetchRecord = useCallback(() => {
    if (mode !== "edit" || !editRef) return;
    getData<PersonRecord>(`/api/v1/people/${encodeURIComponent(editRef)}`, t(`${WIZARD_NS}.record_failed`, "This employee record could not be loaded."))
      .then((data) => {
        const mapped = fromRecord(data, today);
        setValues(mapped.values); setRows(mapped.rows); setManager(mapped.manager);
        setRecord({ status: "ready", id: data.id, message: "" });
      })
      .catch((error: unknown) => setRecord({ status: "error", id: "", message: userErrorMessage(error)}));
  }, [mode, editRef, today, t]);

  useEffect(() => { if (isOpen) fetchRecord(); }, [isOpen, fetchRecord]);
  const loadRecord = () => { setRecord({ status: "loading", id: "", message: "" }); fetchRecord(); };

  useEffect(() => {
    if (!isOpen) { baselineRef.current = null; return; }
    if (baselineRef.current === null && record.status !== "loading") baselineRef.current = snapshot;
  }, [isOpen, record.status, snapshot]);
  const requestClose = useCallback(() => {
    if (saving) return;
    const baseline = baselineRef.current;
    if (baseline !== null && baseline !== snapshot) { setConfirmClose(true); return; }
    onClose();
  }, [saving, snapshot, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, requestClose]);

  // Focus moves to the dialog once, when it opens. It must not depend on requestClose: that changes with every
  // keystroke (it closes over the form snapshot), and refocusing the dialog then takes the caret out of the field.
  useEffect(() => { if (isOpen) dialogRef.current?.focus(); }, [isOpen]);

  // A new page starts at its top, so Back/Next never leave the reader mid-page. Declared before the
  // focus effect so a jump to a field scrolls to that field afterwards.
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [step, activeGroup]);

  // Focus runs after the target section has rendered: the step may have just changed.
  useEffect(() => {
    if (!focusRequest || focusRequest.tick === handledFocus.current || step !== 2 || activeGroup !== groupOfSection(focusRequest.section)) return;
    handledFocus.current = focusRequest.tick;
    const target = document.getElementById(`ecw-${focusRequest.key}`) ?? document.getElementById(`ecw-sec-${focusRequest.section}`);
    target?.scrollIntoView({ block: "center" });
    target?.focus();
  }, [focusRequest, step, activeGroup]);

  const status = useMemo(() => formStatus(values, rows, manager, t, today), [values, rows, manager, t, today]);
  const rowIssues = useMemo(() => rowErrors(rows, t, today), [rows, t, today]);
  // Row errors are already part of status.invalid (formStatus adds them), so they are not counted twice.
  const left = status.missing.length + status.invalid.length;

  if (!isOpen) return null;

  const onChange = (key: string, value: Scalar) => {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      // Smart default: an Indian state implies India when no country is chosen yet.
      if (key === "presentState" && value && !String(prev.presentCountry ?? "")) next.presentCountry = "india";
      return next;
    });
    setFromResume((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
    setSaveError(null);
  };
  const onBlur = (key: string) => {
    setTouched((prev) => ({ ...prev, [key]: true }));
    // Smart default: compose the legal name from the name parts once, if it is still empty.
    if (NAME_KEYS.has(key)) {
      setValues((prev) => {
        if (String(prev.fullLegalName ?? "").trim() || !String(prev.firstName ?? "").trim() || !String(prev.lastName ?? "").trim()) return prev;
        return { ...prev, fullLegalName: [prev.firstName, prev.middleName, prev.lastName].map((part) => String(part ?? "").trim()).filter(Boolean).join(" ") };
      });
    }
  };
  const onRows = (group: RowGroupId, next: Row[]) => { setRows((prev) => ({ ...prev, [group]: next })); setSaveError(null); };

  const jump = (key: string, section: string) => {
    setStep(2);
    setActiveGroup(groupOfSection(section));
    setTouched((prev) => ({ ...prev, [key]: true }));
    setFocusRequest((prev) => ({ key, section, tick: (prev?.tick ?? 0) + 1 }));
  };
  const nextMissing = () => {
    const issue = status.missing[0] ?? status.invalid[0];
    if (issue) jump(issue.key, issue.section);
  };

  const groupIndex = Math.max(0, WIZARD_GROUPS.findIndex((item) => item.id === activeGroup));
  /** Next validates only the current group: it stops on the first error and focuses it. */
  const goNext = () => {
    const current = WIZARD_GROUPS[groupIndex]!; // groupIndex is clamped to a valid index above.
    const inGroup = new Set<string>(current.sections.map((section) => section.id));
    const issues = [...status.missing, ...status.invalid].filter((issue) => inGroup.has(issue.section));
    if (issues.length > 0) {
      setTouched((prev) => ({ ...prev, ...Object.fromEntries(issues.map((issue) => [issue.key, true])) }));
      jump(issues[0]!.key, issues[0]!.section);
      return;
    }
    if (groupIndex < WIZARD_GROUPS.length - 1) setActiveGroup(WIZARD_GROUPS[groupIndex + 1]!.id);
    else setStep(3);
  };
  const goBack = () => {
    if (groupIndex > 0) setActiveGroup(WIZARD_GROUPS[groupIndex - 1]!.id);
    else setStep(1);
  };

  const readResume = (text: string) => {
    const found = extractResume(text, today);
    const result = applyResume(values, rows, found, today);
    setValues(result.values);
    setRows(result.rows);
    setFromResume((prev) => ({ ...prev, ...Object.fromEntries(result.filled.map((key) => [key, true])) }));
    setResumeRows(result.rowsAdded);
    setResume({ result, extras: { ctc: found.currentCtc || found.expectedCtc } });
    const rowsAdded = Object.values(result.rowsAdded).reduce((sum, n) => sum + (n ?? 0), 0);
    if (result.filled.length + rowsAdded > 0) { setStep(2); setActiveGroup(FIRST_GROUP_ID); }
  };
  const applyResumeValue = (key: string, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setFromResume((prev) => ({ ...prev, [key]: true }));
    setResume((prev) => prev && ({ ...prev, result: { ...prev.result, filled: [...prev.result.filled, key], conflicts: prev.result.conflicts.filter((item) => item.key !== key) } }));
  };
  const applyAllResumeValues = () => { for (const conflict of resume?.result.conflicts ?? []) applyResumeValue(conflict.key, conflict.proposed); };

  const storeDraft = () => {
    const stored = saveDraft(values, rows, new Date());
    setDraft({ offer: null, savedAt: stored?.savedAt ?? "", failed: !stored });
  };
  const restoreDraft = () => {
    if (!draft.offer) return;
    setValues((prev) => ({ ...prev, ...draft.offer!.values })); // offer checked above
    setRows(draft.offer.rows);
    setDraft({ offer: null, savedAt: "", failed: false });
    setStep(2);
  };
  const discardDraft = () => { clearDraft(); setDraft({ offer: null, savedAt: "", failed: false }); };

  const submit = async () => {
    if (left > 0) {
      setTouched(Object.fromEntries([...status.missing, ...status.invalid].map((issue) => [issue.key, true])));
      setStep(2);
      nextMissing();
      return;
    }
    setSaving(true);
    setSaveError(null);
    const body = buildPersonPayload(values, rows, manager, mode);
    const isEdit = mode === "edit";
    const result = await sendJson<Saved>(isEdit ? `/api/v1/people/${encodeURIComponent(record.id)}` : "/api/v1/people", {
      method: isEdit ? "PATCH" : "POST",
      body,
      idempotencyKey: isEdit ? undefined : idempotencyKey.current,
      fallback: k("save_failed", "The employee could not be saved. Try again."),
    });
    setSaving(false);
    if (!result.ok || !result.data) {
      setSaveError({ message: result.error?.message ?? k("save_failed", "The employee could not be saved. Try again."), issues: result.error?.details ?? [] });
      return;
    }
    const saved = result.data;
    // Payroll and base currency live on the employee master record, saved right after the person exists.
    const payrollCurrency = String(values.payrollCurrency ?? "").trim();
    const baseCurrency = String(values.baseCurrency ?? "").trim();
    if (payrollCurrency || baseCurrency) {
      const currencyFailed = k("currency_failed", "The employee was saved, but the payroll currency could not be set. Set it on the Employee master tab.");
      const master = await sendJson<unknown>(`/api/v1/people/${encodeURIComponent(saved.id)}/master`, {
        method: "PATCH",
        body: {
          currency: { ...(payrollCurrency ? { payrollCurrency } : {}), ...(baseCurrency ? { baseCurrency } : {}) },
          // The master edit is audited with a reason: the hire's own change reason when it is long enough, otherwise the hire itself.
          reason: String(values.changeReason ?? "").trim().length >= CHANGE_REASON_MIN_LENGTH ? String(values.changeReason).trim() : k("currency_change_reason", "Pay currency recorded at hire"),
        },
        idempotencyKey: newIdempotencyKey(),
        fallback: currencyFailed,
      });
      if (!master.ok) setSaveError({ message: master.error?.message ?? currencyFailed, issues: [] });
    }
    // Never fall back to the internal id: it is not an employee code and must not reach the directory.
    const code = saved.employeeCode ?? saved.employee_code ?? (String(values.employeeCode ?? "").trim() || "");
    idempotencyKey.current = newIdempotencyKey();
    if (mode === "create") clearDraft();
    onSave?.({
      id: code,
      dbId: saved.id,
      persisted: true,
      name: `${String(values.firstName ?? "")} ${String(values.lastName ?? "")}`.trim(),
      role: String(values.designation ?? ""),
      dept: String(values.department ?? ""),
      location: String(values.location ?? ""),
      status: String(values.status ?? ""),
      manager: manager?.name ?? null,
      mobile: String(values.mobile ?? ""),
      details: { ...values, ...rows },
    });
    onClose();
  };

  const counts = issuesBySection(status);
  const rowTotal = (ids: readonly string[]) => ids.reduce((sum, id) => sum + (id in rows ? rows[id as RowGroupId].length : 0), 0);
  /** Required-field completion of a group, 0–100. */
  const groupPct = (sectionIds: readonly string[], todo: number) => {
    const required = SECTIONS.filter((section) => sectionIds.includes(section.id))
      .flatMap((section) => section.fields)
      .filter((field) => (!field.visibleWhen || field.visibleWhen(values)) && isRequired(field, values)).length;
    if (required === 0) return todo > 0 ? 0 : 100;
    return Math.max(0, Math.round(((required - Math.min(todo, required)) / required) * 100));
  };
  const overallPct = status.requiredTotal > 0 ? Math.max(0, Math.round(((status.requiredTotal - Math.min(left, status.requiredTotal)) / status.requiredTotal) * 100)) : 100;
  const pctText = (pct: number) => k("pct", "{pct}%", { pct });

  const stepperItems: StepperItem[] = [
    { id: "resume", label: k("step_resume", "Start from a resume"), state: resume ? k("resume_used", "Resume read") : k("optional", "Optional"), tone: step > 1 || resume ? "done" : "idle", disabled: mode === "edit" },
    ...WIZARD_GROUPS.map((group): StepperItem => {
      const ids = group.sections.map((section) => section.id);
      const todo = ids.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0);
      const rowsOnly = group.sections.every((section) => section.kind === "rows");
      return {
        id: group.id,
        label: k(group.titleKey, group.fallback),
        state: todo ? k("to_do", "{n} to do", { n: todo }) : rowsOnly ? k("rows_count", "{n, plural, one {# row} other {# rows}}", { n: rowTotal(ids) }) : k("complete", "Complete"),
        tone: todo ? "todo" : "done",
        disabled: false,
        pct: groupPct(ids, todo),
        icon: groupMeta(group.id),
      };
    }),
    { id: "submit", label: k("step_submit", "Submit"), state: left > 0 ? k("left_count", "{count} left", { count: left }) : k("all_done", "Ready to save"), tone: left > 0 ? "idle" : "done", disabled: false },
  ];
  const activeStepId = step === 1 ? "resume" : step === 3 ? "submit" : activeGroup;
  const selectStep = (id: string) => {
    if (id === "resume") { if (mode !== "edit") setStep(1); return; }
    if (id === "submit") { setStep(3); return; }
    const group = WIZARD_GROUPS.find((item) => item.id === id);
    if (group) { setActiveGroup(group.id); setStep(2); }
  };
  const title = mode === "edit" ? k("title_edit", "Edit employee") : k("title_create", "Add employee");
  const rowsAdded = rowTotal(Object.keys(rows));
  const summary = [
    { key: "filled", value: k("sum_filled_value", "{filled} of {total}", { filled: status.filled, total: status.total }), label: k("sum_filled", "Fields filled") },
    { key: "required", value: String(status.requiredTotal), label: k("sum_required", "Required fields") },
    { key: "left", value: String(left), label: k("sum_left", "Still needed") },
    { key: "rows", value: String(rowsAdded), label: k("sum_rows", "Rows added") },
  ];

  const nextIssue = status.missing[0] ?? status.invalid[0];
  const nextField = nextIssue ? FIELD_BY_KEY.get(nextIssue.key) : undefined;
  const nextLabel = nextIssue ? (nextField ? k(nextField.labelKey, nextField.fallback) : k(WIZARD_GROUPS.flatMap((g) => g.sections).find((sec) => sec.id === nextIssue.section)?.titleKey ?? "step_review", "Review what needs you")) : "";

  const str = (key: string) => String(values[key] ?? "").trim();
  const fullName = [str("firstName"), str("middleName"), str("lastName")].filter(Boolean).join(" ");
  const locationLabel = reference.locations.find((option) => option.value === str("location"))?.label ?? str("location");
  const previewFacts = [
    { id: "designation", label: k("f_designation", "Designation"), value: str("designation") },
    { id: "department", label: k("f_department", "Department"), value: str("department") },
    { id: "location", label: k("f_location", "Work location"), value: locationLabel },
    { id: "joining", label: k("f_joining_date", "Date of joining"), value: dateText(str("joiningDate"), locale) },
    { id: "email", label: k("f_personal_email", "Personal email"), value: str("personalEmail") },
    { id: "mobile", label: k("f_mobile", "Primary mobile"), value: str("mobile") },
    ...(resume?.extras.ctc ? [{ id: "ctc", label: k("x_ctc_resume", "CTC (from resume)"), value: resume.extras.ctc }] : []),
  ];
  const subtitle = [str("designation"), str("department")].filter(Boolean).join(" · ") || k("preview_sub_empty", "Designation and department appear here");

  const primary = () => { if (step === 1) setStep(2); else if (step === 2) goNext(); else void submit(); };
  const onDialogKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey && (event.key === "n" || event.key === "N" || event.code === "KeyN")) { event.preventDefault(); nextMissing(); }
    else if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !saving) {
      event.preventDefault();
      const target = event.target as HTMLElement;
      if (step === 1 && target.id === "ecw-resume-text" && target instanceof HTMLTextAreaElement && target.value.trim()) readResume(target.value);
      else primary();
    }
  };

  return (
    <div className={styles.overlay} onClick={requestClose}>
      <div ref={dialogRef} tabIndex={-1} className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="ecw-title" onClick={(e) => e.stopPropagation()} onKeyDown={onDialogKey}>
        <header className={styles.header}>
          <div className={styles.headTitle}>
            <h2 id="ecw-title" className={styles.title}>{title}</h2>
            <span className={styles.headSub}>{k("head_sub", "{pct}% of required details complete", { pct: overallPct })}</span>
          </div>
          <button type="button" className={styles.iconBtn} onClick={requestClose} disabled={saving} aria-label={k("title_close", "Close")}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className={styles.headMeter} aria-hidden="true"><span className={styles.headMeterFill} style={pctStyle(overallPct)} /></div>
        {confirmClose && (
          <div className={styles.discardBar} role="alertdialog" aria-labelledby="ecw-discard">
            <p id="ecw-discard">{k("discard_prompt", "You have unsaved changes. Close and lose them?")}</p>
            <div className={styles.discardActions}>
              <button type="button" className={styles.discardKeep} onClick={() => setConfirmClose(false)} autoFocus>{k("discard_keep", "Keep editing")}</button>
              <button data-intent="danger" type="button" className={styles.discardConfirm} onClick={() => { setConfirmClose(false); onClose(); }}>{k("discard_confirm", "Close without saving")}</button>
            </div>
          </div>
        )}

        <div className={styles.shell}>
          <div className={styles.rail}>
            <div className={styles.railTop}>
              <ProgressRing pct={overallPct} label={pctText(overallPct)} />
              <span className={styles.railText}>
                <strong>{k("rail_title", "Your progress")}</strong>
                <span>{left > 0 ? k("left_count", "{count} left", { count: left }) : k("all_done", "Ready to save")}</span>
              </span>
            </div>
            <WizardStepper items={stepperItems} activeId={activeStepId} label={k("aria-label_employee_creation_wizard_steps", "Steps")}
              stepOf={(n, total) => k("step_of", "Step {n} of {total}", { n, total })} onSelect={selectStep} />
            <p className={styles.railHint}>{k("kbd_hint", "Alt+N jumps to the next field to fill. Ctrl+Enter continues.")}</p>
          </div>

          <div className={styles.body} ref={bodyRef}>
            {referenceError && <StateNote tone="error">{referenceError}</StateNote>}
            {record.status === "loading" && <StateNote tone="loading">{k("record_loading", "Loading the employee record…")}</StateNote>}
            {record.status === "error" && <StateNote tone="error" onRetry={loadRecord} retryLabel={k("retry", "Try again")}>{record.message}</StateNote>}
            {draft.offer && (
              <div className={styles.draftBar} role="status">
                <Save size={18} aria-hidden="true" />
                <p>{k("draft_found", "A draft from {time} is saved in this tab.", { time: new Intl.DateTimeFormat(locale, { timeStyle: "short", dateStyle: "medium" }).format(new Date(draft.offer.savedAt)) })}</p>
                <div className={styles.actions}>
                  <button type="button" className={styles.btnPrimary} onClick={restoreDraft}>{k("draft_restore", "Restore draft")}</button>
                  <button type="button" className={styles.btnGhost} onClick={discardDraft}>{k("draft_discard", "Discard")}</button>
                </div>
              </div>
            )}
            {resume && step !== 3 && (
              <ResumeSummary key={resume.result.filled.length + resume.result.conflicts.length} result={resume.result} caution={resumeSource.caution} k={k} onUse={applyResumeValue} onUseAll={applyAllResumeValues} onJump={jump} onDismiss={() => setResume(null)} />
            )}

            {step === 1 && <ResumePanel k={k} source={resumeSource} onSource={setResumeSource} onRead={readResume} onSkip={() => setStep(2)} />}

            {step === 2 && record.status !== "loading" && record.status !== "error" && (
              <div key={activeGroup} className={styles.pageIn}>
                <ReviewStep values={values} rows={rows} manager={manager} status={status} rowErrors={rowIssues} touched={touched} fromResume={fromResume}
                  reference={reference} mode={mode} excludeIds={record.id ? [record.id] : []} today={today} t={t}
                  onChange={onChange} onManager={(next) => { setManager(next); setSaveError(null); }} onBlur={onBlur} onRows={onRows}
                  onNextMissing={nextMissing} onJump={jump} activeGroup={activeGroup} resumeRows={resumeRows} />
              </div>
            )}

            {step === 3 && (
              <section className={`${styles.panel} ${styles.submit} ${styles.pageIn}`} aria-labelledby="ecw-submit-title">
                <div className={styles.submitHead}>
                  <ProgressRing pct={overallPct} label={pctText(overallPct)} />
                  <div>
                    <h3 id="ecw-submit-title" className={styles.panelTitle}>{k("step_submit", "Submit")}</h3>
                    <p className={styles.lead}>
                      {left > 0
                        ? k("submit_blocked", "{count, plural, one {# field still needs you} other {# fields still need you}} before this can be saved.", { count: left })
                        : k("submit_ready", "{filled} of {total} fields filled. Everything required is in place.", { filled: status.filled, total: status.total })}
                    </p>
                  </div>
                </div>
                <dl className={styles.summary}>
                  {summary.map((tile) => (
                    <div key={tile.key} className={`${styles.sumTile} ${tile.key === "left" && left > 0 ? styles.sumTileTodo : ""}`}>
                      <dt className={styles.sumLabel}>{tile.label}</dt>
                      <dd className={styles.sumValue}>{tile.value}</dd>
                    </div>
                  ))}
                </dl>
                <ul className={styles.groupList}>
                  {stepperItems.filter((item) => item.id !== "resume" && item.id !== "submit").map((item) => (
                    <li key={item.id}>
                      <button type="button" className={styles.groupRow} onClick={() => selectStep(item.id)}>
                        {item.tone === "todo" ? <CircleAlert size={20} aria-hidden="true" className={styles.tone_todo} /> : <CircleCheck size={20} aria-hidden="true" className={styles.tone_done} />}
                        <span className={styles.groupName}>{item.label}</span>
                        <span className={`${styles.secState} ${item.tone === "todo" ? styles.tone_todo : styles.tone_done}`}>{item.state}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {saveError && (
                  <div role="alert" className={styles.alert}>
                    <CircleAlert size={20} aria-hidden="true" className={styles.tone_todo} />
                    <div className={styles.alertBody}>
                      <p>{saveError.message}</p>
                      {saveError.issues.length > 0 && (
                        <ul>{saveError.issues.map((issue) => <li key={`${issue.field}-${issue.issue}`}><strong>{issue.field}</strong>: {issue.issue}</li>)}</ul>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>

          <PreviewCard name={fullName} placeholderName={k("preview_name_empty", "New employee")} subtitle={subtitle} facts={previewFacts}
            pct={overallPct} pctLabel={pctText(overallPct)} title={k("preview_title", "Live preview")} emptyValue={k("preview_empty", "Not entered yet")} />
        </div>

        <footer className={styles.footer}>
          <NextFieldButton label={nextLabel} caption={k("next_field", "Next field to fill")} doneText={k("all_required_done", "All required fields complete")}
            shortcut={k("next_field_shortcut", "Alt+N")} onClick={nextMissing} />
          <div className={styles.footerActions}>
            {mode === "create" && (
              <span className={styles.draftState} aria-live="polite">{draft.failed ? k("draft_failed", "Draft could not be saved") : draft.savedAt ? k("draft_saved", "Draft saved") : ""}</span>
            )}
            {step > 1 && (
              <button type="button" className={styles.btnGhost} disabled={saving || (mode === "edit" && step === 2 && groupIndex === 0)} onClick={() => (step === 2 ? goBack() : setStep(2))}>
                <ArrowLeft size={16} aria-hidden="true" className={styles.flipRtl} />{k("back", "Back")}
              </button>
            )}
            {mode === "create" && (
              <button type="button" className={styles.btnGhost} onClick={storeDraft} disabled={saving} title={k("draft_note", "Kept in this browser tab only. PAN, Aadhaar, passport and bank details are never saved in a draft.")}>
                <Save size={16} aria-hidden="true" /><span className={styles.btnLabel}>{k("save_draft", "Save draft")}</span>
              </button>
            )}
            {step < 3 && (
              <button type="button" className={styles.btnPrimary} onClick={primary} aria-keyshortcuts="Control+Enter">
                {k("next", "Next")}<ArrowRight size={16} aria-hidden="true" className={styles.flipRtl} />
              </button>
            )}
            {step === 3 && (
              <button data-intent="success" type="button" className={styles.btnPrimary} disabled={saving || record.status === "loading" || record.status === "error"} onClick={() => { void submit(); }}>
                {saving ? k("saving", "Saving…") : mode === "edit" ? k("save_edit", "Save changes") : k("save_create", "Create employee")}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

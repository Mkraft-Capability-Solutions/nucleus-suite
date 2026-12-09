"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Pencil, RotateCw } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import type { EmployeeMasterView } from "@/lib/employee-master/contract";
import styles from "./EmployeeMasterPanel.module.css";
import { failureKey, type ApiFailure } from "./employee-master/api";
import { CustomFieldsSection } from "./employee-master/custom";
import { fieldId, FormField, NS } from "./employee-master/fields";
import { CHANGE_REASON_MAX_LENGTH } from "@/lib/employee-master/contract";
import { useEmployeeMaster, useMasterEditor, useMasterReference, type EntitiesLoad } from "./employee-master/hooks";
import { isRecordId, localToday } from "./employee-master/model";
import { ExpatSection, PaySection } from "./employee-master/sections";
import { VisaSection } from "./employee-master/visa";

export type MasterToast = (title: string, message: string, tone: "success" | "error" | "info" | "warning") => void;
type Props = { employeeRef: string | null | undefined; onToast?: MasterToast };

/**
 * Employee master (GET/PATCH /api/v1/people/:id/master): pay currency, expatriate / international worker,
 * visa & immigration and tenant-defined custom fields. View mode by default; Edit for holders of employee.write.
 */
export default function EmployeeMasterPanel({ employeeRef, onToast }: Props) {
  const { t } = useTranslation();
  const employeeId = isRecordId(employeeRef) ? employeeRef : null;
  const { load, reload, setView } = useEmployeeMaster(employeeId);
  const { entities, canWrite } = useMasterReference();
  const [editing, setEditing] = useState(false);
  const today = localToday();

  if (!employeeId) return <div className={styles.panel}><p className={styles.notice}>{t(`${NS}.not_saved`)}</p></div>;
  if (load.state === "loading") {
    return (
      <div className={styles.panel} role="status" aria-label={t(`${NS}.loading`)}>
        {[0, 1, 2].map((row) => <div key={row} className={styles.skeletonBlock} />)}
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div className={styles.panel}>
        <div className={styles.alert} role="alert">
          <span>{t(`${NS}.error_${failureKey(load.failure)}`)}</span>
          <button type="button" className={styles.btnSecondary} onClick={reload}><RotateCw size={14} aria-hidden="true" />{t(`${NS}.retry`)}</button>
        </div>
      </div>
    );
  }

  const { view } = load;
  return (
    <div className={styles.panel}>
      <header className={styles.panelHead}>
        <div>
          <h2 className={styles.title}>{t(`${NS}.title`)}</h2>
          <p className={styles.subtitle}>{t(`${NS}.subtitle`)}</p>
        </div>
        {!editing && (
          <div className={styles.actions}>
            <button type="button" className={styles.btnSecondary} onClick={reload}><RotateCw size={14} aria-hidden="true" />{t(`${NS}.reload`)}</button>
            {canWrite && <button type="button" className={styles.btnPrimary} onClick={() => setEditing(true)}><Pencil size={14} aria-hidden="true" />{t(`${NS}.edit`)}</button>}
          </div>
        )}
      </header>
      {!canWrite && <p className={styles.subtle}>{t(`${NS}.read_only_hint`)}</p>}
      {editing ? (
        <MasterEditForm key={view.version} employeeId={employeeId} view={view} entities={entities} today={today} onToast={onToast}
          onSaved={(next) => { setView(next); setEditing(false); }}
          onCancel={() => setEditing(false)}
          onConflict={() => { setEditing(false); reload(); }} />
      ) : (
        <>
          <PaySection view={view} edit={null} />
          <ExpatSection view={view} edit={null} entities={entities} />
          <VisaSection view={view} edit={null} today={today} />
          <CustomFieldsSection view={view} edit={null} />
        </>
      )}
    </div>
  );
}

function MasterEditForm({ employeeId, view, entities, today, onToast, onSaved, onCancel, onConflict }: {
  employeeId: string; view: EmployeeMasterView; entities: EntitiesLoad; today: string; onToast?: MasterToast;
  onSaved: (view: EmployeeMasterView) => void; onCancel: () => void; onConflict: () => void;
}) {
  const { t } = useTranslation();
  const editor = useMasterEditor(employeeId, view);
  const { dirty } = editor;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const focusFirstError = (paths: string[]) => {
    const first = paths[0];
    if (!first) return;
    window.requestAnimationFrame(() => {
      const element = document.getElementById(fieldId(first));
      element?.scrollIntoView({ block: "center" });
      element?.focus();
    });
  };

  const fail = (failure: ApiFailure) => {
    const key = failureKey(failure);
    onToast?.(t(`${NS}.toast_failed_title`), t(`${NS}.error_${key}`), key === "versionConflict" ? "warning" : "error");
    if (key === "versionConflict") onConflict();
    if (key === "validation") focusFirstError(failure.details.map((detail) => detail.field));
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (editor.pending) return;
    const outcome = await editor.submit();
    switch (outcome.kind) {
      case "saved":
        onToast?.(t(`${NS}.toast_saved_title`), t(`${NS}.toast_saved_message`), "success");
        onSaved(outcome.view);
        return;
      case "unchanged":
        onToast?.(t(`${NS}.toast_unchanged_title`), t(`${NS}.toast_unchanged_message`), "info");
        return;
      case "invalid": {
        const paths = Object.keys(editor.validate());
        onToast?.(t(`${NS}.toast_invalid_title`), t(`${NS}.toast_invalid_message`, { count: paths.length }), "warning");
        focusFirstError(paths);
        return;
      }
      case "failed":
        fail(outcome.failure);
        return;
    }
  };

  const cancel = () => {
    if (dirty && !window.confirm(t(`${NS}.unsaved_warning`))) return;
    onCancel();
  };

  const edit = { draft: editor.draft, errors: editor.errors, update: editor.update };
  const errorCount = Object.keys(editor.errors).length;
  return (
    <form className={styles.form} onSubmit={(event) => { void onSubmit(event); }} noValidate>
      {errorCount > 0 && <div className={styles.alert} role="alert"><span>{t(`${NS}.toast_invalid_message`, { count: errorCount })}</span></div>}
      <PaySection view={view} edit={edit} />
      <ExpatSection view={view} edit={edit} entities={entities} />
      <VisaSection view={view} edit={edit} today={today} />
      <CustomFieldsSection view={view} edit={{ draft: editor.draft, errors: editor.errors, updateCustom: editor.updateCustom }} />
      <FormField path="reason" label={t(`${NS}.reason_label`)} required error={editor.errors.reason} hint={t(`${NS}.reason_hint`)}>
        {(aria) => (
          <textarea className={styles.control} {...aria} rows={2} maxLength={CHANGE_REASON_MAX_LENGTH} value={editor.draft.reason}
            onChange={(event) => editor.update("reason", event.target.value, "reason")} />
        )}
      </FormField>
      <footer className={styles.formFooter}>
        <button type="button" className={styles.btnSecondary} onClick={cancel} disabled={editor.pending}>{t(`${NS}.cancel`)}</button>
        <button data-intent="success" type="submit" className={styles.btnPrimary} disabled={editor.pending || !dirty || errorCount > 0} aria-busy={editor.pending || undefined}>
          {editor.pending ? t(`${NS}.saving`) : t(`${NS}.save`)}
        </button>
      </footer>
    </form>
  );
}

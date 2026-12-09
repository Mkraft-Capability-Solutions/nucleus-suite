"use client";

import { useEffect, useId, useRef, useState } from "react";
import styles from "./Platform.module.css";
import { platformCall, usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

export const SAAS_ADMINS_API = "/api/v1/platform/roles/saas-admins";
/** Mirrors SAAS_ADMIN_REASON in src/server/platform-control/role-grants.ts (server is authoritative). */
export const SAAS_REASON = { min: 8, max: 500 } as const;
const NAME = { min: 2, max: 120 } as const;

export type ScopeOption = { id: string; name: string };
type Created = { userId: string; changed: boolean; reusedExistingUser: boolean; oneTimePassword: string | null };

/** "Create SaaS admin": email, name, optional company scope and reason, in a native modal dialog. */
export default function SaasAdminDialog({ open, scopeRequired, companies, onClose, onCreated }: {
  open: boolean;
  scopeRequired: boolean;
  companies: readonly ScopeOption[];
  onClose: () => void;
  onCreated: (email: string, result: Created) => void;
}) {
  const { k } = usePlatformT();
  const ref = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key per logical submit: reused on retry of the same values, renewed when any value changes.
  const [key, setKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const scope = String(data.get("tenantId") ?? "");
    const body = { email, name: String(data.get("name") ?? "").trim(), tenantId: scope || null, reason: String(data.get("reason") ?? "").trim() };
    setBusy(true);
    setError(null);
    const result = await platformCall<Created>(SAAS_ADMINS_API, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(body) });
    setBusy(false);
    if (result.error !== undefined || !result.data) {
      setError(result.error || k("action_failed"));
      return;
    }
    setKey(crypto.randomUUID());
    form.reset();
    onCreated(email, result.data);
  }

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={`${formId}-title`} aria-describedby={`${formId}-lead`} onClose={onClose}>
      <form className={styles.dialogBody} onChange={() => setKey(crypto.randomUUID())} onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
        <h2 id={`${formId}-title`} className={styles.sectionTitle}>{k("saas_dialog_title")}</h2>
        <p id={`${formId}-lead`} className={styles.muted}>{k("saas_dialog_lead")}</p>
        <FilledField label={k("saas_email")} hint={k("email_placeholder")} name="email" type="email" required maxLength={320} autoComplete="off" />
        <FilledField label={k("saas_name")} name="name" type="text" required minLength={NAME.min} maxLength={NAME.max} autoComplete="off" />
        <FilledField as="select" id={`${formId}-scope`} label={scopeRequired ? k("saas_scope") : <>{k("saas_scope")} <span className={styles.hint}>{k("optional")}</span></>}
          name="tenantId" required={scopeRequired} defaultValue="" hint={scopeRequired ? k("saas_scope_hint_required") : k("saas_scope_hint_optional")}>
          <option value="" disabled={scopeRequired}>{scopeRequired ? k("saas_scope_choose") : k("saas_scope_all")}</option>
          {companies.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}
        </FilledField>
        <FilledField as="textarea" id={`${formId}-reason`} label={k("saas_reason")} name="reason" required minLength={SAAS_REASON.min} maxLength={SAAS_REASON.max}
          hint={k("saas_reason_hint", { min: SAAS_REASON.min })} />
        <div aria-live="polite">{error && <div className={styles.alert} role="alert">{error}</div>}</div>
        <div className={styles.dialogActions}>
          <button type="button" className={styles.buttonSecondary} onClick={onClose} disabled={busy}>{k("saas_cancel")}</button>
          <button type="submit" className={styles.buttonPrimary} disabled={busy}>{busy ? k("working") : k("saas_submit")}</button>
        </div>
      </form>
    </dialog>
  );
}

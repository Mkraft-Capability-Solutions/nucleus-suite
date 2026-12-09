"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { UserPlus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import styles from "./Platform.module.css";
import SaasAdminDialog, { SAAS_ADMINS_API, SAAS_REASON, type ScopeOption } from "./SaasAdminDialog";
import { platformCall, usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

type SaasAdmin = { userId: string; name: string; email: string; scopeTenantId: string | null; scopeTenantName: string | null; grantedAt: string };
type Meta = { canManage?: boolean; scopeRequired?: boolean };
type Notice = { text: string; secret?: string };

/**
 * SaaS admins (ADR NEW_0018 amendment L3): list, create or invite, revoke with a reason. Shown to every principal the
 * server lets read the list (break-glass operator, platform owner, super admin); hidden when the API answers 403.
 */
export default function PlatformSaasAdmins({ companies }: { companies: readonly ScopeOption[] }) {
  const { k, locale } = usePlatformT();
  const titleId = useId();
  const [rows, setRows] = useState<SaasAdmin[] | null>(null);
  const [meta, setMeta] = useState<Meta>({});
  const [hidden, setHidden] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<SaasAdmin | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    void platformCall<SaasAdmin[], Meta>(SAAS_ADMINS_API).then((result) => {
      if (!active) return;
      if (result.status === 403 || result.status === 404) setHidden(true);
      else if (result.error !== undefined) setLoadError(result.error || k("load_failed"));
      else {
        setLoadError(null);
        setRows(result.data ?? []);
        setMeta(result.meta ?? {});
      }
    });
    return () => {
      active = false;
    };
  }, [version, k]);

  if (hidden) return null;
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  return (
    <section className={styles.panel} aria-labelledby={titleId}>
      <div className={styles.sectionHeader}>
        <h2 id={titleId} className={styles.sectionTitle}>{k("saas_title")}</h2>
        {meta.canManage && (
          <button type="button" className={styles.buttonPrimary} onClick={() => { setNotice(null); setCreating(true); }}>
            <UserPlus size={16} aria-hidden="true" />{k("saas_create")}
          </button>
        )}
      </div>
      <p className={styles.muted}>{k("saas_lead")}</p>

      <div aria-live="polite">
        {notice && (
          <p className={styles.notice} role="status">
            {notice.text}
            {notice.secret && <> <span className={styles.code}>{notice.secret}</span></>}
          </p>
        )}
      </div>

      {loadError && <div className={styles.alert} role="alert">{loadError}</div>}
      {!rows && !loadError && <p className={styles.muted} role="status">{k("loading")}</p>}
      {rows?.length === 0 && <p className={styles.muted}>{k("saas_empty")}</p>}
      {rows && rows.length > 0 && (
        <PagedRows rows={rows}>{(pageRows, pager) => (<><table className={styles.table}>
          <caption className={styles.muted}>{k("saas_count", { count: rows.length })}</caption>
          <thead>
            <tr>
              <th scope="col">{k("col_name")}</th>
              <th scope="col">{k("col_email")}</th>
              <th scope="col">{k("saas_col_scope")}</th>
              <th scope="col">{k("col_granted")}</th>
              {meta.canManage && <th scope="col">{k("col_actions")}</th>}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              <tr key={row.userId}>
                <td>{row.name}</td>
                <td>{row.email}</td>
                <td>{row.scopeTenantId ? row.scopeTenantName ?? k("saas_scope_unavailable") : k("saas_scope_all")}</td>
                <td>{dateFormat.format(new Date(row.grantedAt))}</td>
                {meta.canManage && (
                  <td>
                    <button type="button" className={styles.buttonDanger} onClick={() => { setNotice(null); setRevoking(row); }}>{k("saas_revoke")}</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>{pager}</>)}</PagedRows>
      )}

      {meta.canManage && (
        <SaasAdminDialog
          open={creating}
          scopeRequired={meta.scopeRequired === true}
          companies={companies}
          onClose={() => setCreating(false)}
          onCreated={(email, result) => {
            setCreating(false);
            setNotice({
              text: result.oneTimePassword ? k("saas_one_time_password", { email }) : result.changed ? k("saas_created", { email }) : k("saas_already", { email }),
              secret: result.oneTimePassword ?? undefined,
            });
            setVersion((current) => current + 1);
          }}
        />
      )}
      {meta.canManage && (
        <RevokeDialog
          target={revoking}
          onClose={() => setRevoking(null)}
          onRevoked={(email) => {
            setRevoking(null);
            setNotice({ text: k("saas_revoked", { email }) });
            setVersion((current) => current + 1);
          }}
        />
      )}
    </section>
  );
}

/** Destructive confirmation with a mandatory reason (recorded in the platform audit log). */
function RevokeDialog({ target, onClose, onRevoked }: { target: SaasAdmin | null; onClose: () => void; onRevoked: (email: string) => void }) {
  const { k } = usePlatformT();
  const ref = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (target && !dialog.open) dialog.showModal();
    if (!target && dialog.open) dialog.close();
  }, [target]);

  async function submit(form: HTMLFormElement) {
    if (!target) return;
    const reason = String(new FormData(form).get("reason") ?? "").trim();
    setBusy(true);
    setError(null);
    const result = await platformCall(`${SAAS_ADMINS_API}/${encodeURIComponent(target.userId)}/revoke`, { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ reason }) });
    setBusy(false);
    if (result.error !== undefined) {
      setError(result.error || k("action_failed"));
      return;
    }
    setKey(crypto.randomUUID());
    form.reset();
    onRevoked(target.email);
  }

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={`${formId}-title`} aria-describedby={`${formId}-lead`} onClose={onClose}>
      <form className={styles.dialogBody} onChange={() => setKey(crypto.randomUUID())} onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
        <h2 id={`${formId}-title`} className={styles.sectionTitle}>{k("saas_revoke_title")}</h2>
        <p id={`${formId}-lead`} className={styles.muted}>{target ? k("saas_revoke_lead", { email: target.email }) : null}</p>
        <FilledField as="textarea" id={`${formId}-reason`} label={k("saas_reason")} name="reason" required minLength={SAAS_REASON.min} maxLength={SAAS_REASON.max}
          hint={k("saas_reason_hint", { min: SAAS_REASON.min })} />
        <div aria-live="polite">{error && <div className={styles.alert} role="alert">{error}</div>}</div>
        <div className={styles.dialogActions}>
          <button type="button" className={styles.buttonSecondary} onClick={onClose} disabled={busy}>{k("saas_cancel")}</button>
          <button type="submit" className={styles.buttonDanger} disabled={busy}>{busy ? k("working") : k("saas_revoke_submit")}</button>
        </div>
      </form>
    </dialog>
  );
}

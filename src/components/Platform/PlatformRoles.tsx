"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useEffect, useState } from "react";
import styles from "./Platform.module.css";
import { platformCall, usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

const API = "/api/v1/platform/roles";
const SUPER_ADMIN = "super_admin";

type Grant = { userId: string; name: string; email: string; roleCode: string; roleLabel: string; grantedAt: string };

/** Control-plane roles (super admins): list, grant to an existing user by email, revoke. Platform administrator only. */
export default function PlatformRoles() {
  const { k, locale } = usePlatformT();
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  // One key per intended grant: reused on retry of the same email, renewed when the email changes.
  const [grantKey, setGrantKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    let active = true;
    void platformCall<Grant[]>(API).then((result) => {
      if (!active) return;
      if (result.error !== undefined) setLoadError(result.error || k("load_failed"));
      else {
        setLoadError(null);
        setGrants(result.data ?? []);
      }
    });
    return () => {
      active = false;
    };
  }, [version, k]);

  async function grant(form: HTMLFormElement) {
    const email = String(new FormData(form).get("email") ?? "").trim();
    setBusy(true);
    setActionError(null);
    setNotice(null);
    const result = await platformCall<{ changed: boolean }>(API, { method: "POST", headers: { "Idempotency-Key": grantKey }, body: JSON.stringify({ email, roleCode: SUPER_ADMIN }) });
    setBusy(false);
    if (result.error !== undefined) {
      setActionError(result.error || k("action_failed"));
      return;
    }
    setNotice(result.data?.changed ? k("granted", { email }) : k("already_granted", { email }));
    setGrantKey(crypto.randomUUID());
    form.reset();
    setVersion((current) => current + 1);
  }

  async function revoke(item: Grant) {
    if (!window.confirm(k("revoke_confirm", { email: item.email }))) return;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    const result = await platformCall(`${API}/${encodeURIComponent(item.userId)}/revoke`, { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ roleCode: item.roleCode }) });
    setBusy(false);
    if (result.error !== undefined) {
      setActionError(result.error || k("action_failed"));
      return;
    }
    setNotice(k("revoked", { email: item.email }));
    setVersion((current) => current + 1);
  }

  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  return (
    <section className={styles.panel} aria-labelledby="platform-roles-title">
      <h2 id="platform-roles-title" className={styles.sectionTitle}>{k("roles_title")}</h2>
      <p className={styles.muted}>{k("roles_lead")}</p>

      <form className={styles.statusForm} onSubmit={(event) => { event.preventDefault(); void grant(event.currentTarget); }}>
        <FilledField label={k("email_label")} hint={k("email_placeholder")} name="email" type="email" required autoComplete="off" onChange={() => setGrantKey(crypto.randomUUID())} />
        <button type="submit" className={styles.buttonPrimary} disabled={busy}>{busy ? k("working") : k("grant")}</button>
      </form>

      <div aria-live="polite">
        {actionError && <div className={styles.alert} role="alert">{actionError}</div>}
        {notice && <p className={styles.muted} role="status">{notice}</p>}
      </div>

      {loadError && <div className={styles.alert} role="alert">{loadError}</div>}
      {!grants && !loadError && <p className={styles.muted} role="status">{k("loading")}</p>}
      {grants?.length === 0 && <p className={styles.muted}>{k("empty")}</p>}
      {grants && grants.length > 0 && (
        <PagedRows rows={grants}>{(pageRows, pager) => (<><table className={styles.table}>
          <caption className={styles.muted}>{k("count", { count: grants.length })}</caption>
          <thead>
            <tr>
              <th scope="col">{k("col_name")}</th>
              <th scope="col">{k("col_email")}</th>
              <th scope="col">{k("col_role")}</th>
              <th scope="col">{k("col_granted")}</th>
              <th scope="col">{k("col_actions")}</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((item) => (
              <tr key={`${item.userId}-${item.roleCode}`}>
                <td>{item.name}</td>
                <td>{item.email}</td>
                <td>{item.roleLabel}</td>
                <td>{dateFormat.format(new Date(item.grantedAt))}</td>
                <td>
                  <button type="button" className={styles.buttonDanger} disabled={busy} onClick={() => void revoke(item)}>{k("revoke")}</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>{pager}</>)}</PagedRows>
      )}
    </section>
  );
}

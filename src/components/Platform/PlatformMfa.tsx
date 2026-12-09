"use client";

import { useState } from "react";
import styles from "./Platform.module.css";
import TotpQr from "./TotpQr";
import { platformCall, usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

type Enrolment = { otpauthUri: string; secret: string };

/** Authenticator set-up (shown once) and code verification. The secret is never stored in the browser. */
export default function PlatformMfa({ needsSetup }: { needsSetup: boolean }) {
  const { k } = usePlatformT();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    const result = await platformCall<Enrolment>("/api/v1/platform/mfa/setup", { method: "POST", body: "{}" });
    setBusy(false);
    if (result.error !== undefined || !result.data) { setError(result.error || k("mfa_failed")); return; }
    setEnrolment(result.data);
  }

  async function verify(form: HTMLFormElement) {
    setBusy(true);
    setError(null);
    const result = await platformCall("/api/v1/platform/mfa/verify", { method: "POST", body: JSON.stringify({ code: String(new FormData(form).get("code") ?? "") }) });
    setBusy(false);
    if (result.error !== undefined) { setError(result.error || k("mfa_failed")); return; }
    window.location.replace("/platform");
  }

  const showCodeForm = !needsSetup || enrolment !== null;
  return (
    <div className={styles.page}>
      <section className={styles.panel} aria-labelledby="platform-mfa-title">
        <h1 id="platform-mfa-title" className={styles.title}>{k("mfa_title")}</h1>
        <p className={styles.muted}>{needsSetup ? k("mfa_lead_setup") : k("mfa_lead_verify")}</p>
        {needsSetup && !enrolment && (
          <button type="button" className={styles.buttonPrimary} disabled={busy} onClick={() => void start()}>{busy ? k("working") : k("mfa_start")}</button>
        )}
        {enrolment && <TotpQr otpauthUri={enrolment.otpauthUri} secret={enrolment.secret} />}
        {showCodeForm && (
          <form className={styles.statusForm} onSubmit={(event) => { event.preventDefault(); void verify(event.currentTarget); }}>
            <FilledField label={k("login_totp")} name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required autoComplete="one-time-code" />
            <button type="submit" className={styles.buttonPrimary} disabled={busy}>{busy ? k("working") : k("mfa_submit")}</button>
          </form>
        )}
        <div aria-live="assertive">{error && <div className={styles.alert} role="alert">{error}</div>}</div>
      </section>
    </div>
  );
}

"use client";

import { useState } from "react";
import styles from "./Platform.module.css";
import TotpQr from "./TotpQr";
import { platformCall, usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

type LoginResult = { expiresAt?: string; enrolment?: { otpauthUri: string; secret: string } };

/**
 * Sign-in for the hidden operator accounts (platform admin, platform owner). On an account's first sign-in the code is
 * left empty: the server answers with a QR code to add to the authenticator, then the same form is sent with the code.
 * Nothing typed here is stored in the browser.
 */
export default function BreakGlassLogin() {
  const { k } = usePlatformT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [enrolment, setEnrolment] = useState<LoginResult["enrolment"] | null>(null);

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    const result = await platformCall<LoginResult>("/api/v1/platform/break-glass/login", {
      method: "POST",
      body: JSON.stringify({ email: String(data.get("email") ?? ""), password: String(data.get("password") ?? ""), totp: String(data.get("totp") ?? "") }),
    });
    setBusy(false);
    if (result.error !== undefined) {
      setError(result.error || k("login_failed"));
      return;
    }
    if (result.data?.enrolment) {
      setEnrolment(result.data.enrolment);
      return;
    }
    // Full document load: the console renders server-side with the new session.
    window.location.replace("/platform");
  }

  return (
    <div className={styles.page}>
      <section className={styles.panel} aria-labelledby="break-glass-title">
        <h1 id="break-glass-title" className={styles.title}>{k("login_title")}</h1>
        <p className={styles.muted}>{enrolment ? k("login_enrol_lead") : k("login_lead")}</p>
        {enrolment && <TotpQr otpauthUri={enrolment.otpauthUri} secret={enrolment.secret} />}
        <form className={styles.statusForm} onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
          <div hidden={Boolean(enrolment)}>
            <FilledField label={k("login_email")} name="email" type="email" required autoComplete="username" />
          </div>
          <div hidden={Boolean(enrolment)}>
            <FilledField label={k("login_password")} name="password" type="password" required autoComplete="current-password" />
          </div>
          <FilledField id="break-glass-totp" label={k("login_totp")} name="totp" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required={Boolean(enrolment)}
            hint={enrolment ? undefined : k("login_totp_hint")} autoComplete="one-time-code" />
          <button type="submit" className={styles.buttonPrimary} disabled={busy}>{busy ? k("working") : k("login_submit")}</button>
        </form>
        <div aria-live="assertive">{error && <div className={styles.alert} role="alert">{error}</div>}</div>
      </section>
    </div>
  );
}

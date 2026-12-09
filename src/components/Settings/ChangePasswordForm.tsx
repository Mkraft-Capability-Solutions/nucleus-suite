"use client";

import { useId, useState } from "react";
import styles from "@/components/Entitlements/Entitlements.module.css";
import { useTranslation } from "@/context/I18nContext";
import { FilledFieldFrame } from "@/components/Common/FilledField";
import own from './ChangePasswordForm.module.css';

const MIN_PASSWORD_LENGTH = 16;
const MAX_PASSWORD_LENGTH = 128;
const RATE_LIMITED_STATUS = 429;

/** Maps a Better Auth error response to a locale key in the auth namespace. */
function errorKey(status: number | undefined, code: unknown): string {
  if (status === RATE_LIMITED_STATUS) return "cpErrRate";
  switch (code) {
    case "INVALID_PASSWORD": return "cpErrCurrent";
    case "PASSWORD_TOO_SHORT": return "cpErrMin";
    case "PASSWORD_TOO_LONG": return "cpErrLong";
    case "PASSWORD_ALREADY_SET":
    case "SAME_PASSWORD": return "cpErrSame";
    default: return "cpErrGeneric";
  }
}

/**
 * Change the signed-in user's password (Better Auth /api/auth/change-password); other sessions are
 * signed out. Used after signing in with a one-time password from the platform administrator.
 */
export default function ChangePasswordForm() {
  const id = useId();
  const { t } = useTranslation();
  const [state, setState] = useState({ busy: false, error: "", done: "", field: "" });

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    const currentPassword = String(data.get("currentPassword") ?? "");
    const newPassword = String(data.get("newPassword") ?? "");
    const confirm = String(data.get("confirmPassword") ?? "");
    if (newPassword.length < MIN_PASSWORD_LENGTH) return setState({ busy: false, error: t("auth", "cpErrMin"), done: "", field: "new" });
    if (newPassword !== confirm) return setState({ busy: false, error: t("auth", "cpErrMatch"), done: "", field: "confirm" });
    setState({ busy: true, error: "", done: "", field: "" });
    const response = await fetch("/api/auth/change-password", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: true }),
    }).catch(() => null);
    if (!response?.ok) {
      const body = await response?.json().catch(() => null);
      const key = errorKey(response?.status, body?.code);
      return setState({ busy: false, error: t("auth", key), done: "", field: key === "cpErrCurrent" ? "current" : "" });
    }
    form.reset();
    setState({ busy: false, error: "", done: t("auth", "cpDone"), field: "" });
  }

  return (
    <form
      className={`${styles.config ?? ''} ${own.configDynPaddingLeftBorderTop}`}
      
      aria-labelledby={`${id}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <h4 id={`${id}-title`} className={own.dynMargin} >{t("auth", "cpTitle")}</h4>
      {state.error && <div className={styles.alert} role="alert">{state.error}</div>}
      {state.done && <p className={styles.status} role="status">{state.done}</p>}
      <FilledFieldFrame id={`${id}-current`} required className={own.input} label={t("auth", "cpCurrent")}>
        {(control) => <input {...control} name="currentPassword" type="password" autoComplete="current-password" aria-invalid={state.field === "current" || undefined} />}
      </FilledFieldFrame>
      <FilledFieldFrame id={`${id}-new`} required className={own.input} label={t("auth", "cpNew")} hint={t("auth", "cpHint")}>
        {(control) => <input {...control} name="newPassword" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} aria-invalid={state.field === "new" || undefined} />}
      </FilledFieldFrame>
      <FilledFieldFrame id={`${id}-confirm`} required className={own.input} label={t("auth", "cpConfirm")}>
        {(control) => <input {...control} name="confirmPassword" type="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} aria-invalid={state.field === "confirm" || undefined} />}
      </FilledFieldFrame>
      <div className={styles.actions}>
        <button type="submit" className={styles.buttonPrimary} disabled={state.busy}>{state.busy ? t("auth", "cpBusy") : t("auth", "cpTitle")}</button>
      </div>
    </form>
  );
}

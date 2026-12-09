"use client";

import Link from "next/link";
import { useState } from "react";
import styles from "./Platform.module.css";
import { usePlatformT } from "./usePlatformT";

/** Shown at /platform to a signed-in user who holds no control-plane role. */
export default function NotPlatformOperator({ email }: { email: string }) {
  const { k } = usePlatformT();
  const [busy, setBusy] = useState(false);
  async function switchAccount() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
    try {
      localStorage.removeItem("nucleus_user");
    } catch {
      // Storage unavailable: nothing cached to clear.
    }
    // Full document load on purpose: the signed-out state must not keep any in-memory session data.
    window.location.replace("/login?callbackUrl=%2Fplatform");
  }
  return (
    <div className={styles.page}>
      <section className={styles.panel} aria-labelledby="not-operator-title">
        <h1 id="not-operator-title" className={styles.title}>{k("console_title")}</h1>
        <p>{k("not_operator", { email })}</p>
        <div className={styles.statusForm}>
          <button type="button" className={styles.buttonPrimary} onClick={switchAccount} disabled={busy}>
            {busy ? k("signing_out") : k("switch_account")}
          </button>
          <Link className={styles.buttonSecondary} href="/workspace">{k("back_to_workspace")}</Link>
        </div>
      </section>
    </div>
  );
}

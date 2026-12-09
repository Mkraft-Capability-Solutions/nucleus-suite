"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import styles from "./Platform.module.css";
import { usePlatformT } from "./usePlatformT";
import FilledField from "@/components/Common/FilledField";

/**
 * Authenticator enrolment: a QR code to scan, plus the key for manual entry. Drawn in the browser from the set-up link
 * (never sent anywhere else, never stored). The QR uses the current text colour on the card surface (theme tokens).
 */
export default function TotpQr({ otpauthUri, secret }: { otpauthUri: string; secret: string }) {
  const { k } = usePlatformT();
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void QRCode.toString(otpauthUri, { type: "svg", errorCorrectionLevel: "M", margin: 1 }).then((markup) => { if (active) setSvg(markup); });
    return () => { active = false; };
  }, [otpauthUri]);

  return (
    <div className={styles.statusForm}>
      <figure className={styles.qr} aria-label={k("mfa_qr_alt")}>
        {svg ? <span role="img" aria-label={k("mfa_qr_alt")} dangerouslySetInnerHTML={{ __html: svg }} /> : <span className={styles.muted}>{k("working")}</span>}
      </figure>
      <FilledField label={k("mfa_secret_label")} readOnly value={secret.replace(/(.{4})/g, "$1 ").trim()} aria-readonly="true" />
    </div>
  );
}

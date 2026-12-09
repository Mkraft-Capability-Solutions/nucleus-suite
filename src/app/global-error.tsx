"use client";

import { useEffect } from 'react';
import { t } from '@/lib/i18n';
import { userErrorMessage } from "@/lib/errors/user-message";
import styles from './global-error.module.css';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Root layout global error:', error);
  }, [error]);

  return (
    <html lang="en">
      <body
        className={styles.dynMarginPadding} 
      >
        <div
          className={styles.dynMaxWidthWidth} 
        >
          <div
            className={styles.dynWidthHeight} 
          >
            !
          </div>

          <div>
            <span
              className={styles.dynFontSizeFontWeight} 
            >
              {t('errors.system_error', 'System Error')}
            </span>
            <h1
              className={styles.dynFontSizeFontWeight2} 
            >
              {t('errors.app_failure', 'Application Failure')}
            </h1>
            <p
              className={styles.dynFontSizeColor} 
            >
              {t('errors.app_failure_desc', 'A fatal error occurred in the core framework layout. Nucleus diagnostic telemetry has captured this state. Please restart or reload the session.')}
            </p>
            <p
                className={styles.dynFontSizeColor3} 
>
{userErrorMessage(error)}
</p>
          </div>

          <div className={styles.dynDisplayGap} >
            <button
              onClick={() => reset()}
              className={styles.dynPaddingBorderRadius} 
            >
              {t('common.reload_session', 'Reload Session')}
            </button>
            <button
              onClick={() => { window.location.replace('/'); }}
              className={styles.dynPaddingBorderRadius2} 
            >
              {t('common.go_home', 'Go to Home')}
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}

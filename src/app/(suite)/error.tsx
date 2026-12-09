"use client";

import { useEffect } from 'react';
import Link from 'next/link';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import RefreshIcon from '@mui/icons-material/Refresh';
import HomeIcon from '@mui/icons-material/HomeOutlined';
import { useTranslation } from '@/context/I18nContext';
import { userErrorMessage } from "@/lib/errors/user-message";
import styles from './error.module.css';
import iconSize from "@/styles/icon-size.module.css";

export default function GlobalRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useTranslation();

  useEffect(() => {
    // Log unexpected client-side exceptions
    console.error('Unhandled route error:', error);
  }, [error]);

  return (
    <main
      className={styles.dynMinHeightDisplay} 
    >
      <div
        className={styles.dynMaxWidthWidth} 
      >
        <div
          className={styles.dynWidthHeight} 
        >
          <ErrorOutlineIcon className={iconSize.s38} />
        </div>

        <div>
          <span
            className={styles.dynFontSizeFontWeight} 
          >
            {t('errors.app_error', 'Application Error')}
          </span>
          <h1
            className={styles.dynFontSizeFontWeight2} 
          >
            {t('errors.something_wrong', 'Something Went Wrong')}
          </h1>
          <p
            className={styles.dynFontSizeColor} 
          >
            {t('errors.something_wrong_desc', 'An unexpected error occurred while rendering this interface. Our systems have logged the event. You can attempt to retry the current action or return to the workspace home.')}
          </p>
          <div
              className={styles.dynMarginTopPadding2} 
>
{userErrorMessage(error)}
</div>
        </div>

        <div className={styles.dynDisplayGap} >
          <button
            onClick={() => reset()}
            className={styles.dynDisplayAlignItems} 
          >
            <RefreshIcon className={iconSize.s16} /> {t('common.try_again', 'Try Again')}
          </button>
          <Link
            href="/"
            className={styles.dynDisplayAlignItems2} 
          >
            <HomeIcon className={iconSize.s16} /> {t('common.return_home', 'Return to Home')}
          </Link>
        </div>
      </div>
    </main>
  );
}

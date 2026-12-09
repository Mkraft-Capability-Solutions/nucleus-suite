"use client";

import Link from 'next/link';
import ShieldAlert from '@mui/icons-material/Shield';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useTranslation } from '@/context/I18nContext';
import styles from './ForbiddenView.module.css';
import iconSize from "@/styles/icon-size.module.css";

export default function ForbiddenView() {
  const { t } = useTranslation();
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
          <ShieldAlert className={iconSize.s38} />
        </div>

        <div>
          <span
            className={styles.dynFontSizeFontWeight} 
          >
            {t('errors.forbidden', '403 Forbidden')}
          </span>
          <h1
            className={styles.dynFontSizeFontWeight2} 
          >
            {t('errors.access_denied', 'Access Denied')}
          </h1>
          <p
            className={styles.dynFontSizeColor} 
          >
            {t('errors.forbidden_desc', 'You do not have the required permissions or role clearance to access this resource. If you believe this is in error, please contact your Organization Super Administrator or Human Resources Lead.')}
          </p>
        </div>

        <div className={styles.dynDisplayGap} >
          <Link
            href="/"
            className={styles.dynDisplayAlignItems} 
          >
            <ArrowBackIcon className={iconSize.s16} /> {t('common.return_home', 'Return to Home')}
          </Link>
          <Link
            href="/workspace"
            className={styles.dynDisplayAlignItems2} 
          >
            {t('common.open_workspace', 'Open Workspace')}
          </Link>
        </div>
      </div>
    </main>
  );
}

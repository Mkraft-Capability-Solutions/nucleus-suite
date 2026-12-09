"use client";
import Link from 'next/link';
import DnsIcon from '@mui/icons-material/Dns';
import RefreshIcon from '@mui/icons-material/Refresh';
import { useTranslation } from '@/context/I18nContext';
import styles from './page.module.css';
import iconSize from "@/styles/icon-size.module.css";

export default function InternalErrorPage() {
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
          <DnsIcon className={iconSize.s38} />
        </div>

        <div>
          <span
            className={styles.dynFontSizeFontWeight} 
          >
            {t('errors.server_error', '500 Internal Error')}
          </span>
          <h1
            className={styles.dynFontSizeFontWeight2} 
          >
            {t('errors.server_interrupted', 'Server Interrupted')}
          </h1>
          <p
            className={styles.dynFontSizeColor} 
          >
            {t('errors.server_interrupted_desc', 'The system encountered an unexpected condition that prevented it from fulfilling your request. Our technical operations team has been automatically flagged. Please try reloading or checking back shortly.')}
          </p>
        </div>

        <div className={styles.dynDisplayGap} >
          <button
            onClick={() => window.location.reload()}
            className={styles.dynDisplayAlignItems} 
          >
            <RefreshIcon className={iconSize.s16} /> {t('common.reload_page', 'Reload Page')}
          </button>
          <Link
            href="/"
            className={styles.dynDisplayAlignItems2} 
          >
            {t('common.return_home', 'Return to Home')}
          </Link>
        </div>
      </div>
    </main>
  );
}

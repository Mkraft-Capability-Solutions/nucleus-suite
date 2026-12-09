"use client";

import Link from 'next/link';
import SearchOffIcon from '@mui/icons-material/SearchOff';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DashboardIcon from '@mui/icons-material/SpaceDashboardOutlined';
import { useTranslation } from '@/context/I18nContext';
import styles from './NotFoundView.module.css';
import iconSize from "@/styles/icon-size.module.css";

export default function NotFoundView() {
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
          <SearchOffIcon className={iconSize.s38} />
        </div>

        <div>
          <span
            className={styles.dynFontSizeFontWeight} 
          >
            {t('errors.not_found', '404 Not Found')}
          </span>
          <h1
            className={styles.dynFontSizeFontWeight2} 
          >
            {t('errors.page_not_found', 'Resource Not Found')}
          </h1>
          <p
            className={styles.dynFontSizeColor} 
          >
            {t('errors.not_found_desc', 'The page, record, or operational view you are looking for might have been relocated, archived, or is temporarily inaccessible.')}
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
            <DashboardIcon className={iconSize.s16} /> {t('common.open_workspace', 'Open Workspace')}
          </Link>
        </div>
      </div>
    </main>
  );
}

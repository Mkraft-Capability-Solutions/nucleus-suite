'use client';
import { useId } from 'react';
import { FilledField } from '@/components/Common/FilledField';
import { useTranslation } from '@/context/I18nContext';
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from '@/lib/pagination';
import styles from './TablePagination.module.css';

export interface TablePaginationProps {
    currentPage?: number;
    totalItems?: number;
    pageSize?: number;
    onPageChange?: (page: number) => void;
    onPageSizeChange?: (size: number) => void;
    pageSizeOptions?: number[];
    /** While the rows are still loading the bar renders nothing: no "0 of 0" count before data exists. */
    loading?: boolean;
}

/**
 * Reusable enterprise table pagination bar conforming to design system tokens.
 */
export default function TablePagination({
    currentPage = 1,
    totalItems = 0,
    pageSize = DEFAULT_PAGE_SIZE,
    onPageChange,
    onPageSizeChange,
    pageSizeOptions = [...PAGE_SIZE_OPTIONS],
    loading = false
}: TablePaginationProps) {
    const { t } = useTranslation();
    const uid = useId();
    // Counts appear only once there is data; loading and empty tables show their own state instead.
    if (loading || totalItems <= 0) return null;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const startRecord = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const endRecord = Math.min(currentPage * pageSize, totalItems);

    return (
        <div className={styles.dynDisplayAlignItems} >
            <div className={styles.dynDisplayAlignItems2} >
                <span>
                    {t('common.showing', 'Showing')} <strong className={styles.dynColor} >{startRecord}</strong> {t('common.to', 'to')} <strong className={styles.dynColor} >{endRecord}</strong> {t('common.of', 'of')} <strong className={styles.dynColor} >{totalItems}</strong> {t('common.entries', 'entries')}
                </span>
                <span className={styles.dynMarginColor} >|</span>
                <FilledField
                    as="select"
                    compact
                    id={`${uid}-page-size`}
                    className={`pageSize ${styles.pageSize}`}
                    label={t('common.rows', 'Rows')}
                    value={pageSize}
                    onChange={(e) => {
                        if (onPageSizeChange) onPageSizeChange(Number(e.target.value));
                        if (onPageChange) onPageChange(1);
                    }}
                >
                    {pageSizeOptions.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                    ))}
                </FilledField>
            </div>

            <div className={styles.dynDisplayAlignItems2} >
                <button
                    type="button"
                    className={`btnPrev ${styles.dynPaddingHeight}`}
                    disabled={currentPage <= 1}
                    onClick={() => onPageChange && onPageChange(currentPage - 1)}
                >
                    {t('common.prev', '← Prev')}
                </button>

                <span className={styles.dynPaddingColor} >
                    {t('common.page', 'Page')} <strong className={styles.dynColor2} >{currentPage}</strong> {t('common.of', 'of')} <strong>{totalPages}</strong>
                </span>

                <button
                    type="button"
                    className={`btnNext ${styles.dynPaddingHeight2}`}
                    disabled={currentPage >= totalPages}
                    onClick={() => onPageChange && onPageChange(currentPage + 1)}
                >
                    {t('common.next', 'Next →')}
                </button>
            </div>
        </div>
    );
}

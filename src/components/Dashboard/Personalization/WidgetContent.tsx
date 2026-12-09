'use client';

import { useMemo, useState } from 'react';
import ChevronRight from '@mui/icons-material/ChevronRight';
import PeopleOutline from '@mui/icons-material/PeopleOutline';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import NorthEast from '@mui/icons-material/NorthEast';
import { useTranslation } from '@/context/I18nContext';
import type { WidgetDefinition, WidgetInstance, AccessCheck } from '@/lib/dashboard-layout';
import { WIDGET_NS, widgetSource, type Formatter, type WidgetView } from './widget-sources';
import { useWidgetData } from './use-widget-data';
import styles from './PersonalDashboard.module.css';
import iconSize from "@/styles/icon-size.module.css";

/** Navigation rows from the widget catalog (links widgets only; data widgets read their API). */
export type WidgetRow = { label: string; detail?: string; target?: string; module?: string };

const todayIso = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const TONES = ['signal', 'info', 'ok', 'pending', 'agent', 'flag'] as const;
const tone = (index: number) => TONES[index % TONES.length];
const initials = (label: string) => label.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0] ?? '').join('').toUpperCase();
const titleCase = (value: string) => value.replace(/[_-]+/g, ' ').replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

function ViewBody({ view, limit }: { view: WidgetView; limit: number }) {
    switch (view.kind) {
        case 'empty':
            return <div className={styles.emptyState} role="status" data-empty-reason={view.reason}><span className={styles.emptyIcon}><InfoOutlined className={iconSize.s18} /></span><p>{view.message}</p></div>;
        case 'metrics':
            return <div className={styles.metricGrid}>{view.rows.slice(0, limit).map(row => <div className={styles.metric} key={row.key}><strong>{row.value}</strong><span>{row.unit}</span><p>{row.label}</p></div>)}</div>;
        case 'bars':
            return <div>{view.rows.slice(0, limit).map(row => <div key={row.key} className={styles.progressRow}>
                <div className={styles.progressLabel}><strong>{row.label}</strong><span>{row.caption}</span></div>
                <div className={styles.bar} role="progressbar" aria-label={row.label} aria-valuetext={row.caption} aria-valuenow={row.value} aria-valuemin={0} aria-valuemax={row.total}><span className={styles.dynWidth} style={{ '--ic-1': `${Math.min(100, Math.max(0, row.total > 0 ? row.value / row.total * 100 : 0))}%` }} /></div>
            </div>)}</div>;
        case 'list':
            return <div className={styles.rows}>{view.rows.slice(0, limit).map((row, index) => <div className={styles.row} key={row.key}>
                <span className={styles.badge} data-tone={tone(index)} aria-hidden="true">{initials(row.label)}</span>
                <div className={styles.rowText}><strong>{row.label}</strong>{row.detail && row.count === undefined && <p>{row.detail}</p>}</div>
                {(row.count !== undefined || row.status) && <div className={styles.rowMeta}>
                    {row.count !== undefined && <span className={styles.count} data-zero={row.count === 0} aria-label={row.detail}><PeopleOutline className={iconSize.s14} />{row.count}</span>}
                    {row.status && <span className={styles.status}>{row.status}</span>}</div>}</div>)}</div>;
        default: {
            const unreachable: never = view;
            return unreachable;
        }
    }
}

function DataWidget({ definition, limit }: { definition: WidgetDefinition; limit: number }) {
    const { t: translateText, locale } = useTranslation();
    const source = widgetSource(definition.id);
    const { state, reload } = useWidgetData(source);
    const [today] = useState(todayIso);
    const view = useMemo<WidgetView | null>(() => {
        if (!source || state.status !== 'ready') return null;
        const fmt: Formatter = {
            locale,
            today,
            t: (key, fallback, params) => translateText(`${WIDGET_NS}.${key}`, fallback, params),
            stageLabel: (stage) => translateText('enums', `candidate_stage.${titleCase(stage)}`, titleCase(stage)),
        };
        return source.transform(state.input, fmt);
    }, [source, state, locale, today, translateText]);

    if (!source) return <p className={styles.notice} role="status">{translateText(WIDGET_NS, 'value_unavailable')}</p>;
    if (state.status === 'loading') return <div className={styles.rows} role="status" aria-busy="true" aria-label={translateText(WIDGET_NS, 'loading')}>{[0, 1, 2].map(index => <div key={index} className={styles.skeleton} />)}</div>;
    if (state.status === 'error') {
        if (state.forbidden) return <p className={styles.notice} role="status">{translateText(WIDGET_NS, 'forbidden')}</p>;
        return <div className={styles.notice} role="alert"><p>{translateText(WIDGET_NS, 'error')}</p><button type="button" className={styles.button} onClick={reload}>{translateText(WIDGET_NS, 'retry')}</button></div>;
    }
    return view ? <ViewBody view={view} limit={limit} /> : null;
}

export default function WidgetContent({ definition, instance, rows, allowed, onNavigate, editing }: { definition: WidgetDefinition; instance: WidgetInstance; rows: WidgetRow[]; allowed: AccessCheck; onNavigate: (target: string) => void; editing: boolean }) {
    const { t: translateText } = useTranslation();
    if (definition.kind !== 'links') return <DataWidget definition={definition} limit={instance.limit} />;
    const visible = rows.filter(row => !row.module || allowed(row.module)).slice(0, instance.limit);
    if (!visible.length) return <div className={styles.emptyState} role="status"><span className={styles.emptyIcon}><InfoOutlined className={iconSize.s18} /></span><p>{translateText("components.Dashboard.Personalization.WidgetContent", "text_74585fab8d")}</p></div>;
    const linkText = (row: WidgetRow, field: 'label' | 'detail') => translateText(`${WIDGET_NS}.link_${definition.dataKey}_${row.target ?? ''}_${field}`, row[field] ?? '');
    return <div className={styles.rows}>{visible.map((row, index) => <button type="button" disabled={editing} className={`${styles.row} ${styles.linkRow}`} key={`${row.target}-${row.label}`} onClick={() => row.target && (!row.module || allowed(row.module)) && onNavigate(row.target)}>
        <span className={styles.badge} data-tone={tone(index)} aria-hidden="true"><NorthEast className={iconSize.s16} /></span>
        <div className={styles.rowText}><strong>{linkText(row, 'label')}</strong>{row.detail && <p>{linkText(row, 'detail')}</p>}</div><ChevronRight className={`${styles.chevron} ${iconSize.s20}`} />
    </button>)}</div>;
}

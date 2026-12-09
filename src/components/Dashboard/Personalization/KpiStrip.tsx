'use client';

import { useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from '@/context/I18nContext';
import GlassKpiIcon from '@/components/Common/GlassKpiIcon';
import { WIDGET_NS, toGovernanceKpis, type Formatter, type KpiTile } from './widget-sources';
import { WidgetLoaderContext } from './use-widget-data';
import styles from './PersonalDashboard.module.css';

const GLYPH = { roles: 'shield', members: 'people', integrations: 'activity' } as const;
const TONE = { roles: 'structure', members: 'core', integrations: 'positive' } as const;
type KpiKey = keyof typeof GLYPH;

/** Governance summary tiles; shown only when the layout contains the roles or integrations widget. */
export default function KpiStrip({ widgetIds }: { widgetIds: string[] }) {
    const { t: translateText, locale } = useTranslation();
    const loader = useContext(WidgetLoaderContext);
    const wanted = widgetIds.includes('access') || widgetIds.includes('connectors');
    const [payloads, setPayloads] = useState<{ roles: unknown; connections: unknown } | null>(null);
    useEffect(() => {
        if (!loader || !wanted) return;
        let active = true;
        void Promise.all([loader.read('/api/v1/roles'), loader.read('/api/v1/integrations/connections')]).then(([roles, connections]) => {
            if (active) setPayloads({ roles: roles.ok ? roles.data : null, connections: connections.ok ? connections.data : null });
        });
        return () => { active = false; };
    }, [loader, wanted]);
    const tiles = useMemo<KpiTile[]>(() => {
        if (!payloads) return [];
        const fmt: Formatter = { locale, today: '', t: (key, fallback, params) => translateText(`${WIDGET_NS}.${key}`, fallback, params), stageLabel: (stage) => stage };
        return toGovernanceKpis(payloads.roles, payloads.connections, fmt);
    }, [payloads, locale, translateText]);
    if (!wanted || !tiles.length) return null;
    return <div className={styles.kpiStrip} data-kpi-strip>{tiles.map(tile => <div className={styles.kpiTile} key={tile.key}>
        <GlassKpiIcon metricKey={tile.key} glyph={GLYPH[tile.key as KpiKey]} tone={TONE[tile.key as KpiKey]} className={styles.kpiIcon} />
        <div><strong data-unavailable={tile.value === null}>{tile.value ?? tile.unavailable}</strong><span>{tile.label}</span></div>
    </div>)}</div>;
}

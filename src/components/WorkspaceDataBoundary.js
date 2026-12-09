'use client';
import {useTranslation} from '@/context/I18nContext';


import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadWorkspaceResources } from '@/services/workspace-data.mjs';
import styles from './WorkspaceDataBoundary.module.css';
import BootLoader from '@/components/Common/BootLoader';

/** The workspace configuration is only served to a signed-in member; a lapsed session goes back to sign-in. */
const UNAUTHENTICATED_STATUS = 401;
const SIGN_IN_PATH = '/login';
/** Stable default (an inline [] would re-run the loading effect on every render). */
const NO_RESOURCES = Object.freeze([]);

/**
 * Renders `children` once the configuration `resources` they read are loaded (the shell set: WorkspaceEntry).
 * `prefetch`: configuration loaded alongside but never waited for here (each view that reads it waits for its own set
 * before its code runs, see MainWorkspace). `version`: the configuration version the server rendered; the downloads
 * are usually already running from the page's preload hints, so this mostly waits on them.
 */
export default function WorkspaceDataBoundary({ resources, prefetch = NO_RESOURCES, version, children }) {
    const {t: translateText}=useTranslation();
    const router = useRouter();

    const [state, setState] = useState('loading');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        // Speculative: on failure the view that needs it asks again when it opens and shows that failure itself.
        if (prefetch.length) loadWorkspaceResources(prefetch, version).catch(() => undefined);
        loadWorkspaceResources(resources, version).then(() => {
            if (active) setState('ready');
        }).catch((error) => {
            if (!active) return;
            if (error.status === UNAUTHENTICATED_STATUS) {
                router.replace(SIGN_IN_PATH);
                return;
            }
            setState(error.code === 'WORKSPACE_DISABLED' ? 'disabled' : 'error');
        });
        return () => { active = false; };
    }, [attempt, resources, prefetch, version, router]);

    if (state === 'ready') return children;
    if (state === 'loading') return <BootLoader label={translateText("components.WorkspaceDataBoundary","text_e177bbb93e")} />;
    return (
        <main className={styles.dynMinHeightDisplay}>
            {state === 'disabled' ? <p role="alert">{translateText("components.WorkspaceDataBoundary","text_805f423488")}</p> : state === 'error' ? <>
                <p role="alert">{translateText("components.WorkspaceDataBoundary","text_c04500f833")}</p>
                <button onClick={() => { setState('loading'); setAttempt((value) => value + 1); }}>{translateText("components.WorkspaceDataBoundary","text_942087cc2d")}</button>
            </> : <p role="status" aria-live="polite">{translateText("components.WorkspaceDataBoundary","text_e177bbb93e")}</p>}
        </main>
    );
}

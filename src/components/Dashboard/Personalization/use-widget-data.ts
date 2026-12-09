'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { SourceInput, WidgetSource } from './widget-sources';

/**
 * Same-origin GET reader for the dashboard's widgets. One loader exists per mounted dashboard (and per signed-in
 * identity), so several cards fed by the same route (e.g. /api/v1/home) share one request instead of N. The server
 * owns tenant scope and authorization; the loader only deduplicates in-flight and settled reads for this mount.
 */
/** `data` is meaningful only when `ok`; `forbidden` only when not. */
export type ReadResult = { ok: boolean; data: unknown; forbidden: boolean };
export type WidgetLoader = { read: (path: string) => Promise<ReadResult>; invalidate: (path: string) => void };

/** `scope` identifies the signed-in identity; it prefixes every cache entry so reads never cross users or roles. */
export function createWidgetLoader(scope: string, fetcher: typeof fetch = (input, init) => fetch(input, init)): WidgetLoader {
    const cache = new Map<string, Promise<ReadResult>>();
    const keyOf = (path: string) => `${scope}|${path}`;
    return {
        read(path) {
            const key = keyOf(path);
            const cached = cache.get(key);
            if (cached) return cached;
            const pending = fetcher(path, { cache: 'no-store', credentials: 'same-origin' })
                .then(async (response): Promise<ReadResult> => {
                    const payload = (await response.json().catch(() => null)) as { data?: unknown; items?: unknown } | null;
                    const data = payload?.data ?? payload?.items;
                    if (!response.ok || data === undefined) return { ok: false, data: null, forbidden: response.status === 403 };
                    return { ok: true, data, forbidden: false };
                })
                .catch((): ReadResult => ({ ok: false, data: null, forbidden: false }));
            cache.set(key, pending);
            // Failures are not kept, so a retry really asks the server again.
            void pending.then((result) => { if (!result.ok) cache.delete(key); });
            return pending;
        },
        invalidate(path) { cache.delete(keyOf(path)); },
    };
}

export const WidgetLoaderContext = createContext<WidgetLoader | null>(null);

export type WidgetDataState =
    | { status: 'loading' }
    | { status: 'ready'; input: SourceInput }
    | { status: 'error'; forbidden: boolean };

export function useWidgetData(source: WidgetSource | null): { state: WidgetDataState; reload: () => void } {
    const loader = useContext(WidgetLoaderContext);
    const [state, setState] = useState<WidgetDataState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const primary = source?.primary ?? null;
    const follow = source?.follow;

    useEffect(() => {
        let active = true;
        const run = async (): Promise<WidgetDataState> => {
            if (!primary) return { status: 'ready', input: { primary: null, follow: null } };
            if (!loader) return { status: 'error', forbidden: false };
            const first = await loader.read(primary);
            if (!first.ok) return { status: 'error', forbidden: first.forbidden };
            const followPath = follow?.(first.data) ?? null;
            if (!followPath) return { status: 'ready', input: { primary: first.data, follow: null } };
            const second = await loader.read(followPath);
            if (!second.ok) return { status: 'error', forbidden: second.forbidden };
            return { status: 'ready', input: { primary: first.data, follow: second.data } };
        };
        void run().then((next) => { if (active) setState(next); });
        return () => { active = false; };
    }, [loader, primary, follow, attempt]);

    const reload = useCallback(() => {
        if (loader && primary) loader.invalidate(primary);
        setState({ status: 'loading' });
        setAttempt((n) => n + 1);
    }, [loader, primary]);

    return { state, reload };
}

"use client";
import dynamic from 'next/dynamic';
import { preload } from 'react-dom';
import WorkspaceDataBoundary from '@/components/WorkspaceDataBoundary';
import BootLoader from '@/components/Common/BootLoader';
import { workspaceChunkRequests } from '@/services/workspace-data.mjs';
import { WORKSPACE_SHELL_RESOURCES, WORKSPACE_VIEW_RESOURCES } from '@/services/workspace-resources.mjs';
// While the workspace code downloads the boot loader shows (never a blank screen).
const Workspace = dynamic(() => import('@/components/WorkspaceShell'), { ssr: false, loading: () => <BootLoader /> });
/** The few resources only some views read (a few KB): fetched alongside the shell's, so opening such a view waits for no extra request. */
const VIEW_RESOURCES = Object.values(WORKSPACE_VIEW_RESOURCES).flat();

/**
 * `dataVersion`: the workspace configuration version the server rendered with this page. The shell's configuration
 * starts downloading with the HTML (preload hints, matched by the boundary's fetch: same URL, CORS mode, same-origin
 * credentials), in parallel with the page's code, instead of after it. The views' configuration follows at low
 * priority; the shell never waits for it.
 */
export default function WorkspaceEntry({ dataVersion }: { readonly dataVersion: string }) {
    for (const { url } of workspaceChunkRequests(WORKSPACE_SHELL_RESOURCES, dataVersion)) {
        preload(url, { as: 'fetch', crossOrigin: 'anonymous' });
    }
    for (const { url } of workspaceChunkRequests(VIEW_RESOURCES, dataVersion)) {
        preload(url, { as: 'fetch', crossOrigin: 'anonymous', fetchPriority: 'low' });
    }
    return <WorkspaceDataBoundary resources={WORKSPACE_SHELL_RESOURCES} prefetch={VIEW_RESOURCES} version={dataVersion}><Workspace /></WorkspaceDataBoundary>;
}

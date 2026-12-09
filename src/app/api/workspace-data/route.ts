import { IdentityError, sessionUserId } from '@/server/identity/tenant-context';
import { ACCESS_ERROR_CODE } from '@/server/platform/access';
import { HttpError, fail, requestIdFrom } from '@/server/platform/http';
import { etagMatches, isSessionScoped, parseWorkspaceChunkQuery, preferredEncoding, workspaceChunk } from '@/server/workspace/chunks';
import { sampleDataVariant } from '@/server/workspace/sample-data';

export const dynamic = 'force-dynamic';

/** Global configuration requested by its current version: the URL names this exact content. */
const IMMUTABLE = 'private, max-age=31536000, immutable';
const REVALIDATE = 'private, no-cache';

/**
 * Workspace configuration for the signed-in workspace (legacy readData() resources), in chunks: `?r=a,b` returns only
 * those resources and `&v=<version>` names the configuration version the page was rendered with (see
 * src/server/workspace/chunks.ts). Without `r`, the whole bundle (tools, tests).
 *
 * Signed-in members only. Global configuration holds no tenant data; requested by the current version it is cached
 * by the browser as immutable. Anything that depends on the session (the sample-data workbook, the whole bundle) is
 * built for the session's organisation only, private, revalidated by ETag and varies by cookie.
 */
export async function GET(request: Request) {
    const requestId = requestIdFrom(request.headers);
    if (process.env.DEMO_AUTH_ENABLED === 'false') {
        return fail(new HttpError({ status: 503, code: 'WORKSPACE_DISABLED', message: 'This workspace is not enabled. Contact the application administrator.' }), requestId);
    }
    try {
        await requireSignedIn(request);
        const query = parseWorkspaceChunkQuery(new URL(request.url).searchParams);
        const session = isSessionScoped(query);
        const chunk = await workspaceChunk(query, session ? await sampleDataVariant(request) : null);
        const headers = new Headers({
            'Cache-Control': !session && chunk.current ? IMMUTABLE : REVALIDATE,
            ETag: chunk.etag,
            Vary: session ? 'Cookie, Accept-Encoding' : 'Accept-Encoding',
            'X-Content-Type-Options': 'nosniff',
            'x-request-id': requestId,
        });
        if (etagMatches(request.headers.get('if-none-match'), chunk.etag)) return new Response(null, { status: 304, headers });
        const encoding = preferredEncoding(request.headers.get('accept-encoding'));
        headers.set('Content-Type', 'application/json; charset=utf-8');
        if (encoding !== 'identity') headers.set('Content-Encoding', encoding);
        return new Response(await chunk.encode(encoding), { headers });
    } catch (error) {
        return fail(error, requestId);
    }
}

/** 401 UNAUTHORIZED without a session (503 when identity storage is unavailable); no tenant is needed to read it. */
async function requireSignedIn(request: Request): Promise<void> {
    try {
        await sessionUserId(request.headers);
    } catch (error) {
        if (!(error instanceof IdentityError)) throw error;
        throw new HttpError({ status: error.status, code: ACCESS_ERROR_CODE[error.reason], message: error.message, retryable: error.status === 503 });
    }
}

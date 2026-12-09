import { buildOfflineDocument } from '@/lib/pwa/offline-document';

export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(buildOfflineDocument(), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}

import { buildServiceWorkerSource } from '@/lib/pwa/service-worker-source';

export const dynamic = 'force-static';

export function GET(): Response {
  return new Response(buildServiceWorkerSource(), {
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Service-Worker-Allowed': '/',
    },
  });
}

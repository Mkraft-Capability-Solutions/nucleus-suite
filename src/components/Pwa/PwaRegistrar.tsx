'use client';
import { useEffect } from 'react';
import { PWA_SCOPE, PWA_SERVICE_WORKER_PATH } from '@/lib/pwa/config';

/**
 * Registers the service worker in production builds only. Updates are checked when the app returns
 * to the foreground; a new worker activates itself and serves from the next navigation or reload,
 * so an open form is never reloaded underneath the user.
 */
export default function PwaRegistrar(): null {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return undefined;
    let registration: ServiceWorkerRegistration | null = null;
    const checkForUpdate = () => {
      if (document.visibilityState === 'visible') registration?.update().catch(() => undefined);
    };
    navigator.serviceWorker
      .register(PWA_SERVICE_WORKER_PATH, { scope: PWA_SCOPE, updateViaCache: 'none' })
      .then(result => { registration = result; })
      .catch(() => undefined);
    document.addEventListener('visibilitychange', checkForUpdate);
    return () => document.removeEventListener('visibilitychange', checkForUpdate);
  }, []);
  return null;
}

import { PWA_NEVER_CACHE_PREFIXES } from './config';

export type InstallPlatform = 'prompt' | 'ios' | 'none';

/** True when a request path must never be served from or written to the worker cache. */
export function isNeverCachePath(pathname: string): boolean {
  return PWA_NEVER_CACHE_PREFIXES.some(prefix => pathname === prefix.replace(/\/$/, '') || pathname.startsWith(prefix));
}

/** iPhone/iPad Safari (including iPadOS reporting as macOS with touch); excludes in-app/third-party iOS browsers. */
export function isIosSafari(userAgent: string, maxTouchPoints: number): boolean {
  const iosDevice = /iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  if (!iosDevice) return false;
  return /Safari/.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent);
}

/** Decides which install entry to show; nothing once installed or dismissed. */
export function resolveInstallPlatform(input: {
  standalone: boolean;
  dismissed: boolean;
  hasDeferredPrompt: boolean;
  iosSafari: boolean;
}): InstallPlatform {
  if (input.standalone || input.dismissed) return 'none';
  if (input.hasDeferredPrompt) return 'prompt';
  if (input.iosSafari) return 'ios';
  return 'none';
}

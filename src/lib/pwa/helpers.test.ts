import { describe, expect, it } from 'vitest';
import { isIosSafari, isNeverCachePath, resolveInstallPlatform } from './helpers';
import { PWA_COLORS, PWA_PRECACHE_URLS } from './config';

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';

describe('isNeverCachePath', () => {
  it.each(['/api', '/api/v1/people', '/api/auth/session', '/_next/data/x.json', '/_next/image'])('bypasses %s', path => {
    expect(isNeverCachePath(path)).toBe(true);
  });
  it.each(['/offline.html', '/icons/icon-192.png', '/apiary', '/workspace'])('does not bypass %s', path => {
    expect(isNeverCachePath(path)).toBe(false);
  });
  it('never precaches an API or authenticated workspace path', () => {
    for (const url of PWA_PRECACHE_URLS) {
      expect(isNeverCachePath(url)).toBe(false);
      expect(url.startsWith('/workspace')).toBe(false);
    }
  });
});

describe('isIosSafari', () => {
  it('detects iPhone Safari', () => expect(isIosSafari(IPHONE_SAFARI, 5)).toBe(true));
  it('detects iPadOS desktop-mode Safari by touch points', () => expect(isIosSafari(IPAD_DESKTOP, 5)).toBe(true));
  it('rejects desktop Mac Safari', () => expect(isIosSafari(IPAD_DESKTOP, 0)).toBe(false));
  it('rejects Chrome on iOS', () => expect(isIosSafari(IPHONE_CHROME, 5)).toBe(false));
  it('rejects Android', () => expect(isIosSafari(ANDROID_CHROME, 5)).toBe(false));
});

describe('resolveInstallPlatform', () => {
  const base = { standalone: false, dismissed: false, hasDeferredPrompt: false, iosSafari: false };
  it('prefers the native prompt', () => expect(resolveInstallPlatform({ ...base, hasDeferredPrompt: true, iosSafari: true })).toBe('prompt'));
  it('shows iOS how-to', () => expect(resolveInstallPlatform({ ...base, iosSafari: true })).toBe('ios'));
  it('hides once installed', () => expect(resolveInstallPlatform({ ...base, standalone: true, hasDeferredPrompt: true })).toBe('none'));
  it('hides once dismissed', () => expect(resolveInstallPlatform({ ...base, dismissed: true, iosSafari: true })).toBe('none'));
  it('hides when unsupported', () => expect(resolveInstallPlatform(base)).toBe('none'));
});

describe('PWA colours', () => {
  it('come from appearance tokens', () => {
    expect(PWA_COLORS.background).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(PWA_COLORS.iconGround).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
});

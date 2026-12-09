'use client';
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useTranslation } from '@/context/I18nContext';
import { PWA_DISMISS_STORAGE_KEY, PWA_I18N_NAMESPACE, PWA_ICONS, PWA_PROMPT_DELAY_MS } from '@/lib/pwa/config';
import { isIosSafari, resolveInstallPlatform, type InstallPlatform } from '@/lib/pwa/helpers';
import styles from './PwaInstallPrompt.module.css';

/** Chromium's install event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function readDismissed(): boolean {
  try { return window.localStorage.getItem(PWA_DISMISS_STORAGE_KEY) !== null; } catch { return false; }
}

function rememberDismissed(): void {
  try { window.localStorage.setItem(PWA_DISMISS_STORAGE_KEY, new Date().toISOString()); } catch { /* storage blocked: hide for this session only */ }
}

function isStandalone(): boolean {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

/** Unobtrusive, dismissible install card: native prompt on Android/Chromium, how-to on iOS Safari. */
export default function PwaInstallPrompt() {
  const { t } = useTranslation();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [platform, setPlatform] = useState<InstallPlatform>('none');
  // The latest install event: the delayed check must see it (it used to evaluate with `null` and hide the card).
  const promptRef = useRef<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    // The card shows when the browser offers installation (or on iOS Safari) and stays until installed or dismissed.
    const evaluate = () => setPlatform(resolveInstallPlatform({
      standalone: isStandalone(),
      dismissed: readDismissed(),
      hasDeferredPrompt: promptRef.current !== null,
      iosSafari: isIosSafari(window.navigator.userAgent, window.navigator.maxTouchPoints),
    }));
    const onPrompt = (event: Event) => {
      event.preventDefault();
      const prompt = event as BeforeInstallPromptEvent;
      promptRef.current = prompt;
      setDeferred(prompt);
      evaluate();
    };
    const onInstalled = () => { promptRef.current = null; setDeferred(null); setPlatform('none'); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // iOS has no install event: show its how-to after a short delay.
    const timer = window.setTimeout(evaluate, PWA_PROMPT_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (platform === 'none') return null;
  const label = (key: string) => t(PWA_I18N_NAMESPACE, key);
  const dismiss = () => { rememberDismissed(); setPlatform('none'); };
  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    promptRef.current = null;
    setDeferred(null);
    if (choice.outcome === 'dismissed') rememberDismissed();
    setPlatform('none');
  };
  const ios = platform === 'ios';

  return (
    <aside className={`${styles.card ?? ''} ${styles.cardDynZIndex}`} aria-labelledby="pwa-install-title" role="dialog" aria-modal="false">
      <Image className={styles.icon} src={PWA_ICONS.any192} alt="" width={40} height={40} unoptimized />
      <div className={styles.copy}>
        <p id="pwa-install-title" className={styles.title}>{label(ios ? 'iosTitle' : 'installTitle')}</p>
        <p className={styles.body}>{label(ios ? 'iosSteps' : 'installBody')}</p>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.button} onClick={dismiss}>{label('dismiss')}</button>
        {!ios && <button data-intent="primary" type="button" className={styles.primary} onClick={() => { void install(); }}>{label('installAction')}</button>}
      </div>
    </aside>
  );
}

"use client";
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '@/context/I18nContext';
import {
  NAV_DRAWER_ID,
  NAV_DRAWER_STATE_EVENT,
  NAV_DRAWER_TOGGLE_EVENT,
  useNavLayoutMode,
} from '@/lib/nav-layout';
import styles from './NavDrawer.module.css';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Holds the left rail and the sub-menu. From 768px up it is layout-neutral (display: contents) and the rails dock as
 * before; below 768px it becomes an off-canvas, focus-trapped modal drawer opened by the header menu button through the
 * `nucleus:toggle-nav-drawer` window event. It closes on Escape, on a tap outside and when a screen is opened.
 */
export default function NavDrawer({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const mode = useNavLayoutMode();
  const isDrawer = mode === 'drawer';
  const [requestedOpen, setRequestedOpen] = useState(false);
  const isOpen = isDrawer && requestedOpen;
  const panelRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onToggle = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setRequestedOpen((open) => (typeof detail?.open === 'boolean' ? detail.open : !open));
    };
    window.addEventListener(NAV_DRAWER_TOGGLE_EVENT, onToggle);
    return () => window.removeEventListener(NAV_DRAWER_TOGGLE_EVENT, onToggle);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent(NAV_DRAWER_STATE_EVENT, { detail: { open: isOpen } }));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const panel = panelRef.current;
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () => Array.from(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((node) => node.offsetParent !== null);
    (panel?.querySelector<HTMLElement>('[aria-current="page"]') ?? focusables()[0])?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setRequestedOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const nodes = focusables();
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      returnFocusRef.current?.focus();
    };
  }, [isOpen]);

  return (
    <>
      <div
        id={NAV_DRAWER_ID}
        ref={panelRef}
        className={styles.drawer}
        data-mode={mode}
        data-open={isOpen ? 'true' : undefined}
        role={isDrawer ? 'dialog' : undefined}
        aria-modal={isOpen ? true : undefined}
        aria-label={isDrawer ? t("components.Workspace.NavDrawer", "aria-label_navigation") : undefined}
        inert={isDrawer && !isOpen ? true : undefined}
      >
        {children}
      </div>
      {isOpen && (
        <button
          type="button"
          tabIndex={-1}
          className={styles.scrim}
          aria-label={t("components.Workspace.NavDrawer", "aria-label_close")}
          onClick={() => setRequestedOpen(false)}
        />
      )}
    </>
  );
}

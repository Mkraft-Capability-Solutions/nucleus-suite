"use client";
import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import Close from '@mui/icons-material/Close';
import { SHEET_DRAG_CLOSE_PX } from './mobile-nav';
import styles from './MobileNav.module.css';
import iconSize from "@/styles/icon-size.module.css";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Props = { open: boolean; title: string; closeLabel: string; onClose: () => void; header?: ReactNode; children: ReactNode };

/** Modal sheet that rises from the bottom: focus-trapped, closes on Escape, a scrim tap or a downward drag of the handle. */
export default function BottomSheet({ open, title, closeLabel, onClose, header, children }: Props) {
  const panelRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);

  // The latest onClose is read through a ref: a parent that passes a new function on every render must not re-run
  // the effect, because it focuses the first control and would take the caret out of a field being typed in.
  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const panel = panelRef.current;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const nodes = () => Array.from(panel?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((node) => node.offsetParent !== null);
    (panel?.querySelector<HTMLElement>('[data-autofocus]') ?? nodes()[0])?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onCloseRef.current(); return; }
      if (event.key !== 'Tab') return;
      const list = nodes();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); returnTo?.focus(); };
  }, [open]);

  if (!open) return null;

  const onPointerDown = (event: React.PointerEvent) => { dragStart.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); };
  const onPointerMove = (event: React.PointerEvent) => { if (dragStart.current !== null) setDrag(Math.max(0, event.clientY - dragStart.current)); };
  const onPointerUp = () => {
    if (drag > SHEET_DRAG_CLOSE_PX) onClose();
    dragStart.current = null;
    setDrag(0);
  };

  return (
    <>
      <button type="button" className={styles.scrim} aria-label={closeLabel} tabIndex={-1} onClick={onClose} />
      <div ref={panelRef} className={drag ? `${styles.sheet} ${styles.dragged}` : styles.sheet} role="dialog" aria-modal="true" aria-label={title}
        style={drag ? { '--ic-1': `${drag}px` } : undefined}>
        <div className={styles.sheetHandle} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} aria-hidden="true"><span /></div>
        <div className={styles.sheetHeader}>
          {header}
          <h2 className={styles.sheetTitle} title={title}>{title}</h2>
          <button type="button" className={styles.sheetClose} onClick={onClose} aria-label={closeLabel} title={closeLabel}><Close className={iconSize.s20} /></button>
        </div>
        <div className={styles.sheetBody}>{children}</div>
      </div>
    </>
  );
}

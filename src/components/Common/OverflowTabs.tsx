"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/hooks/useT";
import { anchorMenu, type MenuPosition } from "./anchor-menu";
import { useOverflowItems, type OverflowEntry } from "./useOverflowItems";
import styles from "./OverflowTabs.module.css";

import own from './OverflowTabs.module.css';
/** Gap between the trigger and its menu, and the minimum distance from the viewport edge (px). */
const MENU_OFFSET = 6;
const VIEWPORT_MARGIN = 12;

/** Root class that keeps a tab strip on one row; add it to a strip that uses {@link OverflowMore} directly. */
export const overflowTabsClass = styles.root;

/** Class for a tab's text label so it truncates with an ellipsis while icon and badge stay whole. */
export const overflowTabLabelClass = styles.tabLabel;

/**
 * "More ▾" menu button for a tab strip. Place it as the last (direct) child of the strip.
 * Choosing an entry activates the hidden tab itself, so the view's own selection logic runs unchanged.
 */
export function OverflowMore() {
  const { t } = useT();
  const moreRef = useRef<HTMLSpanElement>(null);
  const hidden = useOverflowItems(moreRef);
  const [requestedOpen, setOpen] = useState(false);
  const open = requestedOpen && hidden.length > 0;
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const menuId = useId();

  // Anchor the menu to the trigger: below and end-aligned, flipped up or inward to stay inside the viewport.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rtl = getComputedStyle(trigger).direction === "rtl";
    setPosition(anchorMenu({
      trigger: trigger.getBoundingClientRect(),
      menu: { width: menu.offsetWidth, height: menu.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rtl, offset: MENU_OFFSET, margin: VIEWPORT_MARGIN,
    }));
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    place();
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: Event) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); triggerRef.current?.focus(); } };
    let frame = 0;
    const reposition = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    const observer = new ResizeObserver(reposition);
    if (triggerRef.current) observer.observe(triggerRef.current);
    if (menuRef.current) observer.observe(menuRef.current);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true);
    };
  }, [open, place]);

  const choose = (entry: OverflowEntry) => {
    setOpen(false);
    entry.element.click();
    triggerRef.current?.focus();
  };

  const onMenuKey = (event: KeyboardEvent<HTMLUListElement>) => {
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (index: number) => buttons[(index + buttons.length) % buttons.length]?.focus();
    if (event.key === "ArrowDown") { event.preventDefault(); focusAt(current + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); focusAt(current - 1); }
    else if (event.key === "Home") { event.preventDefault(); focusAt(0); }
    else if (event.key === "End") { event.preventDefault(); focusAt(buttons.length - 1); }
    else if (event.key === "Escape" || event.key === "Tab") { if (event.key === "Escape") event.preventDefault(); setOpen(false); triggerRef.current?.focus(); }
  };

  const onTriggerKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
  };

  return (
    <span ref={moreRef} className={styles.more} data-overflow-more="" role="presentation">
      <button ref={triggerRef} type="button" className={styles.trigger} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-label={t("common.more_sections", "More sections")} onClick={() => setOpen((value) => !value)} onKeyDown={onTriggerKey}>
        {t("common.more", "More")}<ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <ul ref={menuRef} id={menuId} role="menu" className={`${styles.menu} ${own.placed} ${position ? "" : own.unplaced}`} onKeyDown={onMenuKey}
          style={{ '--ic-1': `${position ? position.top : 0}px`, '--ic-2': `${position ? position.left : 0}px` }}>
          {hidden.map((entry) => (
            <li key={entry.index} role="none">
              <button type="button" role="menuitem" className={styles.item} onClick={() => choose(entry)}>
                {entry.iconMarkup ? <span className={styles.icon} aria-hidden="true" dangerouslySetInnerHTML={{ __html: entry.iconMarkup }} /> : null}
                <span className={styles.label}>{entry.label}</span>
              </button>
            </li>
          ))}
        </ul>,
        // Rendered at the top of the document so no clipping container or window above it can hide the menu.
        document.body,
      )}
    </span>
  );
}

type OverflowTabsProps = HTMLAttributes<HTMLDivElement> & { children: ReactNode };

/** A `role="tablist"` strip that shows the tabs that fit and folds the rest into a "More" menu. */
export default function OverflowTabs({ className, children, ...rest }: OverflowTabsProps) {
  return (
    <div role="tablist" {...rest} className={[className, styles.root].filter(Boolean).join(" ")}>
      {children}
      <OverflowMore />
    </div>
  );
}

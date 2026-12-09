"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

/** The assistant docks as a split canvas from this width up; below it, it is a bottom sheet. */
const DESKTOP_QUERY = "(min-width: 1024px)";
const WIDTH_KEY = "nucleus_assistant_width";
export const CANVAS_MIN = 340;
export const CANVAS_DEFAULT = 400;
const CANVAS_WIDE = 640;
const KEY_STEP = 24;

const subscribeDesktop = (notify: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const readDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;

/** The widest the canvas may grow: the workspace keeps at least 560px (or 40% on very wide screens). */
function maxWidth(): number {
  return Math.max(CANVAS_MIN, Math.min(900, window.innerWidth - Math.max(560, window.innerWidth * 0.4)));
}
const clamp = (value: number) => Math.round(Math.min(maxWidth(), Math.max(CANVAS_MIN, value)));

function readStoredWidth(): number {
  try {
    const stored = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(stored) && stored >= CANVAS_MIN ? stored : CANVAS_DEFAULT;
  } catch {
    return CANVAS_DEFAULT;
  }
}

export type SheetState = "peek" | "full";

/**
 * Layout state of the assistant: the docked canvas width (drag handle, arrow keys, expand-to-wide) on desktop, and
 * the bottom-sheet detent (peek/full) on smaller screens. While the canvas is open on desktop it publishes
 * `html[data-assistant-dock="open"]` and `--assistant-w`, so the workspace reflows beside it instead of under it.
 */
export function useCopilotLayout(isOpen: boolean) {
  const isDesktop = useSyncExternalStore(subscribeDesktop, readDesktop, () => true);
  const [width, setWidth] = useState<number>(() => (typeof window === "undefined" ? CANVAS_DEFAULT : readStoredWidth()));
  const [isWide, setIsWide] = useState(false);
  const [sheet, setSheet] = useState<SheetState>("full");
  const dragStart = useRef<{ x: number; y: number; width: number } | null>(null);

  const effectiveWidth = typeof window === "undefined" ? width : clamp(isWide ? Math.max(width, CANVAS_WIDE) : width);

  const persist = useCallback((next: number) => {
    try { localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* per-viewer preference only */ }
  }, []);

  // Publish the split to the workspace frame (desktop only) and clear it on close/unmount.
  useEffect(() => {
    const root = document.documentElement;
    if (isOpen && isDesktop) {
      root.dataset.assistantDock = "open";
      root.style.setProperty("--assistant-w", `${effectiveWidth}px`);
    } else {
      delete root.dataset.assistantDock;
      root.style.removeProperty("--assistant-w");
    }
    return () => {
      delete root.dataset.assistantDock;
      root.style.removeProperty("--assistant-w");
    };
  }, [isOpen, isDesktop, effectiveWidth]);

  // Re-clamp when the window shrinks so the workspace never collapses under the canvas.
  useEffect(() => {
    const onResize = () => setWidth((prev) => clamp(prev));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isRtl = () => document.documentElement.dir === "rtl";

  const onResizePointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { x: event.clientX, y: event.clientY, width: effectiveWidth };
  };
  const onResizePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const start = dragStart.current;
    if (!start) return;
    const delta = isRtl() ? event.clientX - start.x : start.x - event.clientX;
    setIsWide(false);
    setWidth(clamp(start.width + delta));
  };
  const onResizePointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    if (!dragStart.current) return;
    dragStart.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setWidth((prev) => { persist(prev); return prev; });
  };
  /** Arrow keys resize (the keyboard alternative to dragging); Home/End jump to the minimum/maximum. */
  const onResizeKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const grow = isRtl() ? "ArrowRight" : "ArrowLeft";
    const shrink = isRtl() ? "ArrowLeft" : "ArrowRight";
    let next: number | null = null;
    if (event.key === grow) next = effectiveWidth + KEY_STEP;
    else if (event.key === shrink) next = effectiveWidth - KEY_STEP;
    else if (event.key === "Home") next = CANVAS_MIN;
    else if (event.key === "End") next = maxWidth();
    if (next === null) return;
    event.preventDefault();
    const clamped = clamp(next);
    setIsWide(false);
    setWidth(clamped);
    persist(clamped);
  };

  // Bottom sheet: a vertical drag on the handle moves between peek and full; a tap toggles (no drag-only action).
  const onSheetPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    dragStart.current = { x: event.clientX, y: event.clientY, width: effectiveWidth };
  };
  const onSheetPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (!start) return;
    const dy = event.clientY - start.y;
    if (dy > 32) setSheet("peek");
    else if (dy < -32) setSheet("full");
    else if (Math.abs(dy) < 8) setSheet((prev) => (prev === "full" ? "peek" : "full"));
  };
  /** Keyboard activation of the handle (pointer taps are handled on pointer-up above). */
  const onSheetClick = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.detail === 0) setSheet((prev) => (prev === "full" ? "peek" : "full"));
  };

  return {
    isDesktop,
    width: effectiveWidth,
    minWidth: CANVAS_MIN,
    maxWidth: typeof window === "undefined" ? CANVAS_WIDE : maxWidth(),
    isWide,
    toggleWide: () => setIsWide((prev) => !prev),
    sheet,
    setSheet,
    resizeHandlers: { onPointerDown: onResizePointerDown, onPointerMove: onResizePointerMove, onPointerUp: onResizePointerUp, onPointerCancel: onResizePointerUp, onKeyDown: onResizeKeyDown },
    sheetHandlers: { onPointerDown: onSheetPointerDown, onPointerUp: onSheetPointerUp, onClick: onSheetClick },
  };
}

/** Viewport position (px) for a fixed-position menu anchored to a trigger. */
export type MenuPosition = { top: number; left: number };

type Rect = { top: number; bottom: number; left: number; right: number };
type Size = { width: number; height: number };

/**
 * Places a menu under its trigger, aligned to the trigger's end edge (right in LTR, left in RTL).
 * Flips above the trigger when there is no room below, slides inward when it would cross a side edge,
 * and never starts outside the viewport margin.
 */
export function anchorMenu({ trigger, menu, viewport, rtl = false, offset, margin }: {
  trigger: Rect; menu: Size; viewport: Size; rtl?: boolean; offset: number; margin: number;
}): MenuPosition {
  const below = trigger.bottom + offset;
  const above = trigger.top - offset - menu.height;
  const fitsBelow = below + menu.height <= viewport.height - margin;
  const top = fitsBelow || above < margin ? Math.min(below, Math.max(margin, viewport.height - margin - menu.height)) : above;
  const preferred = rtl ? trigger.left : trigger.right - menu.width;
  const maxLeft = Math.max(margin, viewport.width - margin - menu.width);
  const left = Math.min(Math.max(preferred, margin), maxLeft);
  return { top: Math.round(top), left: Math.round(left) };
}

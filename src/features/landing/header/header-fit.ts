/**
 * Header fit: decides, from measured widths at the current pixel width, how much of the header can stay inline.
 * No breakpoints: the header is a flex row (brand | section links | actions) and this picks the richest state whose
 * natural content width fits the row's content box:
 *   full    brand + links + all actions
 *   compact brand + all actions + menu button (links move into the menu)
 *   tight   brand + theme + menu button (Log in and the CTA move into the menu too)
 *   minimal as tight, with the brand reduced to mark + name (smallest phones)
 * Collapsed parts stay laid out but invisible, so their natural widths remain measurable on every resize, in every
 * locale and after web fonts load.
 */
export type HeaderFit = 'full' | 'compact' | 'tight' | 'minimal';

export interface HeaderFitParts {
  readonly row: HTMLElement;
  readonly brand: HTMLElement;
  readonly links: HTMLElement;
  readonly actions: HTMLElement;
  readonly menuButton: HTMLElement;
}

const WIDE_ONLY = '.lp-wide-only';

/** Rendered width; a `display: contents` wrapper (e.g. the theme switcher) counts as the span of its boxes. */
function width(element: Element): number {
  if (getComputedStyle(element).display !== 'contents') return element.getBoundingClientRect().width;
  const boxes = [...element.children].map((child) => child.getBoundingClientRect()).filter((box) => box.width > 0);
  if (boxes.length === 0) return 0;
  return Math.max(...boxes.map((box) => box.right)) - Math.min(...boxes.map((box) => box.left));
}

/** Width of the actions group: every child, or only the always-visible ones, plus the gaps between them. */
function actionsWidth(actions: HTMLElement, includeWideOnly: boolean): number {
  const gap = Number.parseFloat(getComputedStyle(actions).columnGap) || 0;
  const items = [...actions.children].filter((child) => includeWideOnly || !child.matches(WIDE_ONLY));
  return items.reduce((sum, child) => sum + width(child), 0) + gap * Math.max(0, items.length - 1);
}

/**
 * `fullBrandWidth` is the brand's width with its tagline (recorded while not in `minimal`), so the reduced brand of
 * the `minimal` state never feeds back into the decision (no oscillation between states).
 */
export function measureHeaderFit({ row, brand, links, actions, menuButton }: HeaderFitParts, fullBrandWidth?: number): HeaderFit {
  const style = getComputedStyle(row);
  const available = row.clientWidth - (Number.parseFloat(style.paddingInlineStart) || 0) - (Number.parseFloat(style.paddingInlineEnd) || 0);
  const gap = Number.parseFloat(style.columnGap) || 0;
  const brandW = fullBrandWidth ?? width(brand);
  const menuW = width(menuButton);
  // Sub-pixel rounding guard: one device pixel.
  const slack = 1 / (window.devicePixelRatio || 1);
  if (brandW + links.scrollWidth + actionsWidth(actions, true) + gap * 2 <= available - slack) return 'full';
  if (brandW + actionsWidth(actions, true) + menuW + gap * 2 <= available - slack) return 'compact';
  if (brandW + actionsWidth(actions, false) + menuW + gap * 2 <= available - slack) return 'tight';
  return 'minimal';
}

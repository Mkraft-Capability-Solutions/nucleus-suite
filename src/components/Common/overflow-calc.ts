/** Input for {@link computeOverflow}: measured item widths in DOM order (px). */
export interface OverflowInput {
  widths: readonly number[];
  /** Column gap between items (px). */
  gap: number;
  /** Inner width available to the row (px). */
  available: number;
  /** Width of the "More" trigger (px). */
  moreWidth: number;
  /** Index of the selected item, kept visible whenever possible; -1 when none. */
  activeIndex: number;
}

/**
 * Returns the indices that do not fit and move into the "More" menu, in DOM order.
 * Items keep their order; when the selected item would be hidden it takes the place of the last visible one.
 */
export function computeOverflow({ widths, gap, available, moreWidth, activeIndex }: OverflowInput): number[] {
  const count = widths.length;
  if (count === 0) return [];
  const total = widths.reduce((sum, width) => sum + width, 0) + gap * (count - 1);
  if (total <= available) return [];

  const budget = available - moreWidth - gap;
  const active = activeIndex >= 0 && activeIndex < count ? activeIndex : -1;
  const reserved = active >= 0 ? widths[active] + gap : 0;
  const visible = new Set<number>();
  if (active >= 0 && reserved <= budget + gap) visible.add(active);
  let used = visible.size ? reserved : 0;
  for (let index = 0; index < count; index += 1) {
    if (visible.has(index)) continue;
    const next = widths[index] + gap;
    if (used + next > budget + gap) break;
    visible.add(index);
    used += next;
  }
  const hidden: number[] = [];
  for (let index = 0; index < count; index += 1) if (!visible.has(index)) hidden.push(index);
  return hidden;
}

/** Phones keep the swipeable chip row from the mobile navigation; overflow folding applies above this width. */
export const OVERFLOW_TABS_MOBILE_QUERY = "(max-width: 767px)";

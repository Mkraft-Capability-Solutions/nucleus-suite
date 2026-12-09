"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/hooks/useT";
import { MenuIcon } from "./MenuIcon";
import type { VisibleItem, VisibleMenu } from "./useMenuModel";
import styles from "./Menu.module.css";

type Props = {
  menu: VisibleMenu | null;
  activeCategoryId: string | null;
  activeScreenId: string | null;
  activeItemId: string | null;
  onOpenItem: (item: VisibleItem) => void;
};

/**
 * Bar under the header: the chosen menu's categories. A category opens a mega-menu with its screens; a screen that
 * merges several earlier screens lists them under it, so every earlier screen stays one click away.
 */
export function SubMenuBar({ menu, activeCategoryId, activeScreenId, activeItemId, onOpenItem }: Props) {
  const { t } = useT();
  const panelId = useId();
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openCategory) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(event.target as Node)) setOpenCategory(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpenCategory(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openCategory]);

  if (!menu) return null;
  const base = `navigation.menu.${menu.id}`;
  const category = menu.categories.find((candidate) => candidate.id === openCategory) ?? null;
  const open = (item: VisibleItem) => {
    setOpenCategory(null);
    onOpenItem(item);
  };

  return (
    <div className={styles.subbar} ref={barRef}>
      <div className={styles.subrow}>
        <span className={styles.subtitle}>
          <MenuIcon slug={menu.icon} hue={menu.hue} size="sm" />
          {t(`${base}.label`, menu.id)}
        </span>
        <ul className={styles.subList}>
          {menu.categories.map((candidate, index) => {
            const expanded = candidate.id === openCategory;
            return (
              <li key={candidate.id} className={styles.subItem}>
                <button
                  type="button"
                  className={styles.subButton}
                  // Each tab gets its own hue for its top bar (cycles through the 8 module hue tokens).
                  style={{ "--tab-hue": `var(--hue-${(index % 8) + 1})` } as CSSProperties}
                  data-active={candidate.id === activeCategoryId ? "true" : undefined}
                  aria-expanded={expanded}
                  aria-controls={expanded ? panelId : undefined}
                  onClick={() => setOpenCategory(expanded ? null : candidate.id)}
                >
                  <MenuIcon slug={candidate.icon} hue={menu.hue} size="inline" />
                  <span className={styles.subLabel}>{t(`${base}.categories.${candidate.id}`, candidate.id)}</span>
                  <span className={styles.count}>{candidate.screens.length}</span>
                  <ChevronDown size={14} aria-hidden="true" className={styles.chev} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      {category ? (
        <div className={styles.mega} id={panelId} role="region" aria-label={t(`${base}.categories.${category.id}`, category.id)}>
          <div className={styles.megaSide}>
            <h3>{t(`${base}.categories.${category.id}`, category.id)}</h3>
            <p>{t(`${base}.label`, menu.id)}</p>
          </div>
          <ul className={styles.megaGrid}>
            {category.screens.map((screen) => {
              const [primary, ...merged] = screen.items;
              return (
                <li key={screen.id} className={styles.megaItem} data-active={screen.id === activeScreenId ? "true" : undefined}>
                  <button type="button" className={styles.megaLink} onClick={() => primary && open(primary)} aria-current={primary?.id === activeItemId ? "page" : undefined}>
                    <MenuIcon slug={screen.icon} hue={menu.hue} />
                    <span>
                      <b>{t(`${base}.screens.${screen.id}.label`, screen.id)}</b>
                      <span className={styles.megaDesc}>{t(`${base}.screens.${screen.id}.description`, "")}</span>
                    </span>
                  </button>
                  {merged.length > 0 ? (
                    <ul className={styles.merged} aria-label={t(`${base}.screens.${screen.id}.label`, screen.id)}>
                      {merged.map((item) => (
                        <li key={`${item.domain}/${item.id}`}>
                          <button type="button" className={styles.mergedLink} aria-current={item.id === activeItemId ? "page" : undefined} onClick={() => open(item)}>
                            <MenuIcon slug={item.icon} hue={menu.hue} size="inline" />
                            <span className={styles.mergedLabel}>{item.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

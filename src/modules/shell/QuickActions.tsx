"use client";

import { useMemo } from "react";
import { Pencil, Plus } from "lucide-react";
import { Menu } from "@base-ui/react/menu";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/context/I18nContext";
import { canViewNavigationItem as canViewNavigationItemJs } from "@/lib/navigation-access";

const canViewNavigationItem = canViewNavigationItemJs as (item: { id: string; targetTab: string }, isModuleAllowed: unknown, user: unknown, isNavItemEnabled: (navId: string) => boolean) => boolean;
import { Button, cx, theme, ui } from "@/design/redesign/ui";
import { navTarget } from "./navigation";
import {
  availableActions, normalisePersona, pinnedActions, runQuickAction, usePreference, type QuickAction,
} from "./quick-actions";
import styles from "./Shell.module.css";

const NS = "modules.shell.QuickActions";

type AuthShape = {
  user?: { role?: string; id?: string; email?: string } | null;
  isModuleAllowed: (moduleKey: string, role?: string, userKey?: string) => boolean;
  isNavItemEnabled: (navId: string) => boolean;
};

/** The member's pinned actions plus what they may pin, with a way to open each. */
export function useQuickActions(openNav: (navId: string) => void) {
  const { user, isModuleAllowed, isNavItemEnabled } = useAuth() as unknown as AuthShape;
  const persona = normalisePersona(user?.role);
  const preference = usePreference<string[]>("quick_actions");
  const available = useMemo(() => availableActions(persona, (navId) => {
    const target = navTarget(navId);
    return Boolean(target) && canViewNavigationItem(target!.item, isModuleAllowed, user, isNavItemEnabled);
  }), [persona, isModuleAllowed, isNavItemEnabled, user]);
  const pinned = useMemo(() => pinnedActions(preference.value, persona, available), [preference.value, persona, available]);
  return {
    persona, available, pinned, customised: preference.value !== null, save: preference.save,
    run: (action: QuickAction) => runQuickAction(action, openNav),
  };
}

export { CustomiseQuickActions } from "./QuickActionsCustomise";

/** The "+" menu in the top bar. */
export function QuickActionsMenu({ quick, onCustomise }: { quick: ReturnType<typeof useQuickActions>; onCustomise: () => void }) {
  const { t: translate } = useTranslation();
  const t = (key: string) => translate(NS, key);
  return (
    <Menu.Root>
      <Menu.Trigger className={cx(ui.button, ui.primary, styles.iconTrigger)} aria-label={t("title")} title={t("title")}>
        <Plus aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={cx(theme.scope, ui.menuPositioner)} align="end" sideOffset={6}>
          <Menu.Popup className={cx(ui.menu, styles.menuWide)}>
            <div className={styles.menuHeading}>{t("title")}</div>
            {quick.pinned.length === 0 && <div className={styles.menuEmpty}>{t("nothingPinned")}</div>}
            {quick.pinned.map((action) => (
              <Menu.Item key={action.id} className={ui.menuItem} onClick={() => quick.run(action)}>
                <action.icon aria-hidden="true" />{action.label}
              </Menu.Item>
            ))}
            <div className={ui.menuSeparator} role="separator" />
            <Menu.Item className={ui.menuItem} onClick={onCustomise}><Pencil aria-hidden="true" />{t("customise")}</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** A row of the pinned actions, for the dashboard. */
export function QuickActionsBar({ quick, onCustomise }: { quick: ReturnType<typeof useQuickActions>; onCustomise: () => void }) {
  const { t: translate } = useTranslation();
  const t = (key: string) => translate(NS, key);
  if (quick.available.length === 0) return null;
  return (
    <section className={styles.quickBar} aria-labelledby="quick-actions-title">
      <h2 id="quick-actions-title" className={styles.quickTitle}>{t("title")}</h2>
      <div className={styles.quickList}>
        {quick.pinned.map((action) => (
          <Button key={action.id} icon={action.icon} onClick={() => quick.run(action)}>{action.label}</Button>
        ))}
        <Button variant="ghost" icon={Pencil} onClick={onCustomise}>{t("customiseShort")}</Button>
      </div>
    </section>
  );
}

"use client";
import React, { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';
import Search from '@mui/icons-material/Search';
import ChevronRight from '@mui/icons-material/ChevronRight';
import ArrowBack from '@mui/icons-material/ArrowBack';
import Check from '@mui/icons-material/Check';
import GridView from '@mui/icons-material/GridViewOutlined';
import Volt from '@mui/icons-material/BoltOutlined';
import Company from '@mui/icons-material/ApartmentOutlined';
import LanguageIcon from '@mui/icons-material/Language';
import Palette from '@mui/icons-material/PaletteOutlined';
import Add from '@mui/icons-material/Add';
import Chat from '@mui/icons-material/ChatBubbleOutline';
import SettingsGlyph from '@mui/icons-material/MiscellaneousServicesOutlined';
import Logout from '@mui/icons-material/Logout';
import { useTranslation } from '@/context/I18nContext';
import { useAuth } from '@/context/AuthContext';
import { useAppearance } from '@/context/AppearanceContext';
import { appearances } from '@/lib/appearance';
import { getNavigationDomains } from '@/lib/workspace-navigation';
import { canViewNavigationDomain, canViewNavigationItem } from '@/lib/navigation-access';
import { domainHue } from '@/lib/nav-layout';
import { stripConsoleCode } from '@/lib/display-codes';
import EntitySwitcher from '@/components/Workspace/EntitySwitcher';
import BottomSheet from './BottomSheet';
import { HOME_DOMAIN_ID, domainForTab, filterDomains, selectPrimaryDomains, type MobileNavDomain, type MobileNavItem, UTILITY_HUES } from './mobile-nav';
import styles from './MobileNav.module.css';
import iconSize from "@/styles/icon-size.module.css";

type Icon = ComponentType<{ className?: string }>;
export type MobileAction = { id: string; label: string; icon: Icon; tab?: string; domain?: string };
type View = { kind: 'more' } | { kind: 'domain'; id: string } | { kind: 'company' } | { kind: 'language' } | { kind: 'theme' } | { kind: 'quick' } | { kind: 'settings' };

type Props = {
  activeTab?: string;
  onTabChange: (tab: string, domain?: string, sub?: string) => void;
  onSelectConsole?: (id: string) => void;
  quickActions: MobileAction[];
  settingsItems: MobileAction[];
  onToggleMessages?: () => void;
  onLogout: () => void;
  moreOpen: boolean;
  onMoreOpenChange: (open: boolean) => void;
};

const K = 'components.Navigation.Mobile';
const isConsole = (id: string) => /^s(10|[1-9])$/i.test(id);

/** Phone bottom navigation bar (<768px) and the labelled "More" sheet (<1024px), both built from the navigation catalog. */
export default function MobileNav({ activeTab, onTabChange, onSelectConsole, quickActions, settingsItems, onToggleMessages, onLogout, moreOpen, onMoreOpenChange }: Props) {
  const { t, locale, setLocale, supportedLanguages } = useTranslation();
  const { user, isModuleAllowed, isConsoleAllowed, isNavItemEnabled, tenantAccess, switchTenant } = useAuth();
  const { appearance, setAppearance } = useAppearance();
  const [view, setView] = useState<View>({ kind: 'more' });
  const [query, setQuery] = useState('');
  const label = useCallback((text: string) => stripConsoleCode(t(text)), [t]);
  const tx = (key: string, values?: Record<string, string>) => t(K, key, values);

  const domains = useMemo<MobileNavDomain[]>(() => (getNavigationDomains() as MobileNavDomain[])
    .filter((domain) => canViewNavigationDomain(domain.id, isModuleAllowed, user))
    .map((domain) => ({
      ...domain,
      groups: domain.groups.map((group) => ({ ...group, items: group.items.filter((item) => (isConsole(item.id)
        ? isConsoleAllowed(item.id.toUpperCase(), user?.role)
        : canViewNavigationItem({ id: item.id, targetTab: item.targetTab, platformAdminOnly: item.platformAdminOnly }, isModuleAllowed, user, isNavItemEnabled))) })).filter((group) => group.items.length > 0),
    })), [isModuleAllowed, isConsoleAllowed, isNavItemEnabled, user]);

  const canAsk = isModuleAllowed('analytics', user?.role, user?.id || user?.email);
  const primary = selectPrimaryDomains(user?.role, domains.map((domain) => domain.id), canAsk)
    .map((id) => domains.find((domain) => domain.id === id)).filter(Boolean) as MobileNavDomain[];
  const activeDomainId = domainForTab(domains, activeTab)?.id ?? null;
  const home = domains.find((domain) => domain.id === HOME_DOMAIN_ID);

  const close = useCallback(() => { onMoreOpenChange(false); setView({ kind: 'more' }); setQuery(''); }, [onMoreOpenChange]);
  const openView = (next: View) => { setView(next); onMoreOpenChange(true); };

  const openItem = (domain: MobileNavDomain, item: MobileNavItem) => {
    close();
    if (isConsole(item.id) && onSelectConsole) { onSelectConsole(item.id.toUpperCase()); onTabChange('dashboard', 'dashboard', item.id.toLowerCase()); return; }
    window.dispatchEvent(new CustomEvent('nucleus:navigate_tab', { detail: item.id }));
  };
  const runAction = (action: MobileAction) => { close(); onTabChange(action.tab ?? action.id, action.domain); };

  // Long section tab rows scroll sideways on phones; keep the selected tab in view.
  useEffect(() => {
    if (!window.matchMedia('(max-width: 767px)').matches) return;
    document.querySelectorAll<HTMLElement>('#main-content [role="tablist"] [aria-selected="true"]')
      .forEach((tab) => tab.scrollIntoView({ block: 'nearest', inline: 'center' }));
  }, [activeTab]);

  const langMeta = supportedLanguages.find((lang) => lang.code === locale);
  const companyName = tenantAccess?.tenant?.name as string | undefined;
  const Tile = ({ icon: Glyph, text, hue, onClick, current, detail }: { icon: Icon; text: string; hue: number; onClick: () => void; current?: boolean; detail?: string }) => (
    <li>
      <button type="button" className={styles.tile} data-hue={hue} onClick={onClick} aria-current={current ? 'page' : undefined} title={detail ? `${text}: ${detail}` : text}>
        <span className={styles.tileIcon}><Glyph className={iconSize.s22} /></span>
        <span className={styles.tileLabel}>{text}</span>
        {detail && <span className={styles.tileDetail}>{detail}</span>}
      </button>
    </li>
  );

  const renderMore = () => {
    const found = filterDomains(domains, query, label);
    const searching = query.trim().length > 0;
    return (
      <>
        <label className={styles.search}>
          <Search className={iconSize.s18} aria-hidden="true" />
          <input type="search" data-autofocus value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder={tx('search')} aria-label={tx('search')} />
        </label>
        {searching ? (
          found.length === 0 ? <p className={styles.empty} role="status">{tx('search_empty', { query: query.trim() })}</p> : (
            <ul className={styles.list} role="list">
              {found.flatMap((domain) => domain.groups.flatMap((group) => group.items.map((item) => {
                const Glyph = item.icon as Icon;
                return (
                  <li key={`${domain.id}-${item.id}`}>
                    <button type="button" className={styles.row} data-hue={domainHue(domain.id)} onClick={() => openItem(domain, item)}>
                      <span className={styles.rowIcon}><Glyph className={iconSize.s20} /></span>
                      <span className={styles.rowText}><span>{label(item.label)}</span><small>{label(domain.label)}</small></span>
                    </button>
                  </li>
                );
              })))}
            </ul>
          )
        ) : (
          <>
            <h3 className={styles.groupTitle}>{tx('group_modules')}</h3>
            <ul className={styles.grid} role="list">
              {domains.map((domain) => <Tile key={domain.id} icon={domain.icon as Icon} text={label(domain.label)} hue={domainHue(domain.id)} current={activeDomainId === domain.id} onClick={() => setView({ kind: 'domain', id: domain.id })} />)}
            </ul>
            <h3 className={styles.groupTitle}>{tx('group_workspace')}</h3>
            <ul className={styles.grid} role="list">
              {canAsk && <Tile icon={Volt} text={tx('ask')} hue={UTILITY_HUES.ask} onClick={() => { close(); window.dispatchEvent(new CustomEvent('nucleus:open_copilot')); }} />}
              {quickActions.length > 0 && <Tile icon={Add} text={tx('quick_add')} hue={UTILITY_HUES.quick} onClick={() => setView({ kind: 'quick' })} />}
              {onToggleMessages && <Tile icon={Chat} text={tx('messages')} hue={UTILITY_HUES.messages} onClick={() => { close(); onToggleMessages(); }} />}
              {settingsItems.length > 0 && <Tile icon={SettingsGlyph} text={tx('settings')} hue={UTILITY_HUES.settings} onClick={() => setView({ kind: 'settings' })} />}
            </ul>
            <h3 className={styles.groupTitle}>{tx('group_account')}</h3>
            <ul className={styles.grid} role="list">
              <Tile icon={Company} text={tx('company')} detail={companyName} hue={UTILITY_HUES.company} onClick={() => setView({ kind: 'company' })} />
              <Tile icon={LanguageIcon} text={tx('language')} detail={langMeta?.nativeName} hue={UTILITY_HUES.language} onClick={() => setView({ kind: 'language' })} />
              <Tile icon={Palette} text={tx('theme')} detail={appearance?.name} hue={UTILITY_HUES.theme} onClick={() => setView({ kind: 'theme' })} />
              <Tile icon={Logout} text={tx('sign_out')} hue={UTILITY_HUES.signOut} onClick={() => { close(); onLogout(); }} />
            </ul>
          </>
        )}
      </>
    );
  };

  const choiceList = (items: { id: string; text: string; sub?: string; selected?: boolean; icon?: Icon; hue?: number; onClick: () => void }[]) => (
    <ul className={styles.list} role="list">
      {items.map((item) => {
        const Glyph = item.icon;
        return (
          <li key={item.id}>
            <button type="button" className={styles.row} data-hue={item.hue} aria-current={item.selected ? 'true' : undefined} onClick={item.onClick}>
              {Glyph && <span className={styles.rowIcon}><Glyph className={iconSize.s20} /></span>}
              <span className={styles.rowText}><span>{item.text}</span>{item.sub && <small>{item.sub}</small>}</span>
              {item.selected ? <Check className={iconSize.s18} aria-hidden="true" /> : <ChevronRight aria-hidden="true" className={`${styles.chev} ${iconSize.s18}`} />}
            </button>
          </li>
        );
      })}
    </ul>
  );

  const domainView = view.kind === 'domain' ? domains.find((domain) => domain.id === view.id) : undefined;
  let title = tx('more_title');
  let body: React.ReactNode = null;
  switch (view.kind) {
    case 'more': body = renderMore(); break;
    case 'domain':
      title = domainView ? label(domainView.label) : title;
      body = domainView && domainView.groups.map((group, index) => (
        <section key={group.heading ?? index}>
          {group.heading && <h3 className={styles.groupTitle}>{label(group.heading)}</h3>}
          {choiceList(group.items.map((item) => ({ id: item.id, text: label(item.label), icon: item.icon as Icon, hue: domainHue(domainView.id), selected: activeTab === (item.targetTab ?? item.id), onClick: () => openItem(domainView, item) })))}
        </section>
      ));
      break;
    case 'company':
      title = tx('company');
      body = (
        <>
          {companyName && <p className={styles.current}>{tx('organisation_current', { name: companyName })}</p>}
          <div className={styles.embed}><EntitySwitcher /></div>
          {tenantAccess?.memberships?.length > 1 && choiceList(tenantAccess.memberships.map((membership: { id: string; name: string }) => ({
            id: membership.id, text: membership.name, selected: membership.id === tenantAccess.tenant?.id, onClick: () => { close(); void (switchTenant as (id: string) => Promise<boolean>)(membership.id); },
          })))}
        </>
      );
      break;
    case 'language':
      title = tx('language');
      body = choiceList(supportedLanguages.map((lang) => ({ id: lang.code, text: lang.nativeName, sub: lang.name, selected: lang.code === locale, onClick: () => { setLocale(lang.code); close(); } })));
      break;
    case 'theme':
      title = tx('theme');
      body = choiceList(appearances.map((theme) => ({ id: theme.id, text: theme.name, sub: theme.description, selected: theme.id === appearance?.id, onClick: () => { setAppearance(theme.id); close(); } })));
      break;
    case 'quick':
      title = tx('quick_add');
      body = choiceList(quickActions.map((action) => ({ id: action.id, text: action.label, icon: action.icon, hue: UTILITY_HUES.quick, onClick: () => runAction(action) })));
      break;
    case 'settings':
      title = tx('settings');
      body = choiceList(settingsItems.map((action) => ({ id: action.id, text: action.label, icon: action.icon, hue: UTILITY_HUES.settings, onClick: () => runAction(action) })));
      break;
    default: {
      const exhaustive: never = view;
      return exhaustive;
    }
  }

  const back = view.kind !== 'more' && (
    <button type="button" className={styles.sheetClose} onClick={() => setView({ kind: 'more' })} aria-label={tx('back')} title={tx('back')}><ArrowBack className={iconSize.s20} /></button>
  );

  const barButton = (key: string, Glyph: Icon, text: string, hue: number, active: boolean, onClick: () => void, expanded?: boolean) => (
    <li key={key}>
      <button type="button" className={styles.barBtn} data-hue={hue} aria-current={active ? 'page' : undefined} aria-expanded={expanded} onClick={onClick}>
        <span className={styles.barIcon}><Glyph className={iconSize.s22} /></span>
        <span className={styles.barLabel}>{text}</span>
      </button>
    </li>
  );

  return (
    <>
      <nav className={styles.bar} aria-label={tx('nav_label')}>
        <ul role="list">
          {home && barButton('home', home.icon as Icon, tx('home'), domainHue(HOME_DOMAIN_ID), activeTab === 'dashboard', () => { close(); onTabChange('dashboard'); })}
          {primary.map((domain) => barButton(domain.id, domain.icon as Icon, label(domain.label), domainHue(domain.id), activeDomainId === domain.id, () => openView({ kind: 'domain', id: domain.id }), moreOpen && view.kind === 'domain' && view.id === domain.id))}
          {canAsk && barButton('ask', Volt, tx('ask'), UTILITY_HUES.ask, false, () => { close(); window.dispatchEvent(new CustomEvent('nucleus:open_copilot')); })}
          {barButton('more', GridView, tx('more'), UTILITY_HUES.more, moreOpen && view.kind === 'more', () => (moreOpen && view.kind === 'more' ? close() : openView({ kind: 'more' })), moreOpen && view.kind === 'more')}
        </ul>
      </nav>
      <BottomSheet open={moreOpen} title={title} closeLabel={tx('close')} onClose={close} header={back}>{body}</BottomSheet>
    </>
  );
}

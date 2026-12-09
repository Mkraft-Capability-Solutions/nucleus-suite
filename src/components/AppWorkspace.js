"use client";

import { useTranslation } from '@/context/I18nContext';
import { readData } from '@/services/workspace-data.mjs';

import { getNavigationDomains } from '@/lib/workspace-navigation';
import { resolveNavigationTarget, resolveWorkspaceTab } from '@/lib/workspace-view-resolver';
import { NavPageTitleContext } from '@/lib/nav-page-title';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import React, { useState, useEffect, useRef } from 'react';
import { useOnlineStatus } from '@/lib/http/use-online-status';
import { DemoViewAs } from '@/components/Workspace/DemoViewAs';
import { SideRail } from '@/components/Workspace/menu/SideRail';
import { SubMenuBar } from '@/components/Workspace/menu/SubMenuBar';
import menuStyles from '@/components/Workspace/menu/Menu.module.css';
import { useMenuModel, locateScreen } from '@/components/Workspace/menu/useMenuModel';
import dynamic from 'next/dynamic';
const DocumentsModal = dynamic(() => import('@/modules/documents/DocumentsModal'));
// Menu ids that open the document library modal instead of a screen.
const DOCUMENT_LIBRARY_IDS = new Set(['documents', 'document_vault', 'my_documents']);
import TopNav from '@/components/Workspace/TopNav';
import TopBar from '@/modules/shell/TopBar';
import FlagNotices from '@/modules/shell/FlagNotices';
import { navTarget } from '@/modules/shell/navigation';
import NavDrawer from '@/components/Workspace/NavDrawer';
import { requestNavDrawer } from '@/lib/nav-layout';
import AlertBanner from '@/components/Workspace/AlertBanner';
import AttendanceFAB from '@/components/Workspace/AttendanceFAB';
import MainWorkspace from '@/components/Workspace/MainWorkspace';
import ModuleNotEnabled from '@/components/Entitlements/ModuleNotEnabled';
import { entitlementForNavItem, entitlementForTab } from '@/lib/entitlements/routes';
import { entitlementLabel } from '@/lib/entitlements/tree';
import QuantumCopilot from '@/components/AI/QuantumCopilot';
import AssistantDock from '@/modules/assistant/AssistantDock';
import { openDocuments } from '@/modules/documents/launcher';
import ChatPanel from '@/components/Workspace/ChatPanel';
import LoginView from '@/components/Workspace/LoginView';
import DualPaneNav from '@/components/Navigation/DualPaneNav';
import CtcExceptionModal from '@/components/Dashboard/Modals/CtcExceptionModal';
import DataImportModal from '@/components/Workspace/DataImportModal';
import { HRMSProvider, useHRMS } from '@/context/HRMSContext';
import { useAuth } from '@/context/AuthContext';
import { bypassesTenantPlan, isTenantlessPlatformOperator, PLATFORM_LANDING_TAB, PLATFORM_TABS } from '@/lib/platform-operator';
import { getOperationalModule } from '@/lib/operational-module-registry';
import styles from '@/app/page.module.css';
import { useScrollableTables } from '@/hooks/useScrollableTables';
import Toast from '@/components/Workspace/Toast';
import toastStyles from '@/components/Workspace/Toast.module.css';

import { usePathname, useRouter } from 'next/navigation';

const NAV_STATE_KEY = 'nucleus_nav_state';

/** Redesigned modules whose screens fit the viewport (tables scroll inside their panels). */
const FIT_MODULES = new Set(['core_hr', 'documents', 'attendance', 'leave', 'lifecycle']);
/** Navigation items that always open a redesigned workspace, whatever the interface mode. */
const WORKSPACE_NAV_MODULES = { attendance_workspace: 'attendance', leave_workspace: 'leave', lifecycle_workspace: 'lifecycle' };

// Route-to-Tab dictionary for direct URLs like /people, /leave, /attendance, /payroll.
// Domains are navigation-catalog ids, so the side menu and breadcrumb resolve the page.
const ROUTE_MODULE_MAP = {
  people: { tab: 'people_core', domain: 'core_hr', sub: 'core_people' },
  people_core: { tab: 'people_core', domain: 'core_hr', sub: 'core_people' },
  directory: { tab: 'people_core', domain: 'core_hr', sub: 'directory' },
  employees: { tab: 'people_core', domain: 'core_hr', sub: 'core_people' },
  leave: { tab: 'leaves', domain: 'core_hr', sub: 'core_leaves' },
  leaves: { tab: 'leaves', domain: 'core_hr', sub: 'core_leaves' },
  attendance: { tab: 'attendance', domain: 'core_hr', sub: 'core_attendance' },
  roster: { tab: 'attendance', domain: 'workforce_ops', sub: 'ops_rosters' },
  payroll: { tab: 'payroll', domain: 'payroll_finance', sub: 'payroll_global' },
  payslips: { tab: 'payroll', domain: 'payroll_finance', sub: 'payslips' },
  loans: { tab: 'payroll', domain: 'payroll_finance', sub: 'loans' },
  onboarding: { tab: 'onboarding', domain: 'core_hr', sub: 'core_onboarding' },
  lifecycle: { tab: 'onboarding', domain: 'core_hr', sub: 'lifecycle' },
  organization: { tab: 'team', domain: 'core_hr', sub: 'core_org' },
  team: { tab: 'team', domain: 'core_hr', sub: 'teams' },
  recruitment: { tab: 'recruitment', domain: 'talent', sub: 'talent_ats' },
  talent: { tab: 'recruitment', domain: 'talent', sub: 'talent_ats' },
  performance: { tab: 'performance', domain: 'talent', sub: 'talent_performance' },
  learning: { tab: 'learning', domain: 'talent', sub: 'talent_learning' },
  experience: { tab: 'experience', domain: 'talent', sub: 'talent_experience' },
  settings: { tab: 'settings', domain: 'platform', sub: 'platform_integrations' },
  integrations: { tab: 'integrations', domain: 'platform', sub: 'platform_integrations' },
  compliance: { tab: 'compliance', domain: 'core_hr', sub: 'core_compliance' },
  access_control: { tab: 'access_control', domain: 'platform', sub: 'platform_access_control' },
  analytics: { tab: 'analytics', domain: 'analytics_ai', sub: 'analytics_exec' },
  insights: { tab: 'analytics', domain: 'analytics_ai', sub: 'analytics_exec' },
  helpdesk: { tab: 'helpdesk', domain: 'core_hr', sub: 'core_operations' },
  contract_workforce: { tab: 'contract_workforce', domain: 'core_hr', sub: 'core_workforce' },
  attendance_workspace: { tab: 'attendance', domain: 'core_hr', sub: 'attendance_workspace' },
  'attendance-workspace': { tab: 'attendance', domain: 'core_hr', sub: 'attendance_workspace' },
  leave_workspace: { tab: 'leaves', domain: 'core_hr', sub: 'leave_workspace' },
  leave_report: { tab: 'leaves', domain: 'core_hr', sub: 'leave_report' },
  'leave-workspace': { tab: 'leaves', domain: 'core_hr', sub: 'leave_workspace' },
  lifecycle_workspace: { tab: 'onboarding', domain: 'core_hr', sub: 'lifecycle_workspace' },
  'lifecycle-workspace': { tab: 'onboarding', domain: 'core_hr', sub: 'lifecycle_workspace' },
  documents: { tab: 'documents', domain: 'documents', sub: 'document_vault' },
  document_vault: { tab: 'documents', domain: 'documents', sub: 'document_vault' },
};

/** Platform console routes open as in-shell views (the same items the Platform console menu group selects). */
const PLATFORM_ROUTES = {
  '/platform': { tab: 'platform_companies', domain: 'platform', sub: 'platform_companies' },
  '/platform/demo-data': { tab: 'demo_data', domain: 'platform', sub: 'demo_data' },
  '/platform/master-data': { tab: 'platform_master_data', domain: 'platform', sub: 'platform_master_data' },
};
const PLATFORM_USERS_ROUTE = { tab: 'platform_company_users', domain: 'platform', sub: 'platform_company_users' };

/** The workspace view a URL path opens, or undefined. `search` selects the users view of /platform. */
function routeMapping(pathname, search = '') {
  const clean = (pathname || '').replace(/\/+$/, '') || '/';
  if (clean === '/platform' && new URLSearchParams(search).get('view') === 'users') return PLATFORM_USERS_ROUTE;
  if (PLATFORM_ROUTES[clean]) return PLATFORM_ROUTES[clean];
  const [first = '', screen] = clean.replace(/^\//, '').split('/');
  const base = ROUTE_MODULE_MAP[first.toLowerCase()];
  // /<module>/<screen>: the screen is a navigation item id (e.g. /payroll/payslips), so a link opens that screen.
  if (base && screen && /^[a-z0-9_]+$/i.test(screen)) return { ...base, sub: screen.toLowerCase() };
  return base;
}

const AppContent = () => {
  const { t } = useTranslation();
  const { user, isLoading, isModuleAllowed, isEntitled, tenantAccess } = useAuth();
  // Pulse is the only shell; the redesigned shell from v2 stays switched off.
  const shellRedesigned = false;
  const pathname = usePathname();
  const router = useRouter();
  const workspaceRef = useRef(null);
  // Once the workspace has shown, a background session re-check never swaps the header, menus and body for a loader.
  const [shellReady, setShellReady] = useState(false);
  if (!isLoading && user && !shellReady) setShellReady(true);
  const online = useOnlineStatus();
  useScrollableTables(workspaceRef, Boolean(user));
  const { toasts, removeToast, showToast } = useHRMS();

  // ── Restore last-active page from URL first, then sessionStorage ──
  const initialMapped = typeof window !== 'undefined'
    ? routeMapping(window.location.pathname, window.location.search)
    : undefined;

  // The saved page belongs to the user who left it: after a sign-out, the next person in the same tab starts on
  // their own default screen, never on the previous user's page or console.
  const navOwner = user?.id ?? user?.email ?? null;
  const savedNav = (() => {
    if (typeof window === 'undefined' || !navOwner) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(NAV_STATE_KEY) || 'null');
      return saved && saved.owner === navOwner ? saved : null;
    } catch { return null; }
  })();

  // Active navigation states — seeded from current route URL first, then sessionStorage
  // New navigation model (see openMenuItem below); hooks stay above every early return.
  const menus = useMenuModel();
  const [chosenMenuId, setChosenMenuId] = useState(null);
  const [activeDomain, setActiveDomain] = useState(
    initialMapped?.domain ?? savedNav?.activeDomain ?? readData("components.AppWorkspace", "initialState_1")
  );
  const [activeSubFeature, setActiveSubFeature] = useState(
    initialMapped?.sub ?? savedNav?.activeSubFeature ?? (user?.defaultConsole?.toLowerCase() || readData("components.AppWorkspace", "initialState_2"))
  );
  // The document library is a modal, not a screen: a request for its old screen (a /documents link,
  // a saved session, the assistant, a menu) opens the modal over the current screen instead.
  const requestedTab = initialMapped?.tab ?? savedNav?.activeTab ?? readData("components.AppWorkspace", "initialState_3");
  const startsInLibrary = useRef(requestedTab === 'documents');
  const [activeTab, setActiveTabState] = useState(requestedTab === 'documents' ? 'people_core' : requestedTab);
  const setActiveTab = (tab) => {
    if (tab === 'documents') { openDocuments(); return; }
    setActiveTabState(tab);
  };
  const [showCatalog, setShowCatalog] = useState(false);
  const [isRightNavOpen, setIsRightNavOpen] = useState(() => window.matchMedia('(min-width: 961px)').matches);
  const [searchQuery, setSearchQuery] = useState('');
  // A menu item requested by an event (assistant, alerts); applied below exactly like a menu click.
  const [pendingSubFeature, setPendingSubFeature] = useState(null);
  // Active company chosen in the header switcher (server-validated); passed to the assistant as context.
  const [activeCompanyId, setActiveCompanyId] = useState(null);
  useEffect(() => {
    const onEntity = (event) => {
      const selection = event?.detail?.selection;
      setActiveCompanyId(selection && typeof selection === 'object' && selection.companyId ? selection.companyId : null);
    };
    window.addEventListener('nucleus:active-entity-changed', onEntity);
    return () => window.removeEventListener('nucleus:active-entity-changed', onEntity);
  }, []);

  // A platform operator with no company lands on Platform console > All companies, never on a tenant screen.
  const tenantlessOperator = isTenantlessPlatformOperator(user, tenantAccess);
  if (tenantlessOperator && !PLATFORM_TABS.includes(activeTab)) {
    setActiveDomain('platform');
    setActiveSubFeature(PLATFORM_LANDING_TAB);
    setActiveTab(PLATFORM_LANDING_TAB);
  }

  // MultipliersKraft Active Console ('S1' through 'S10')
  const [activeConsole, setActiveConsole] = useState(
    savedNav?.activeConsole ?? (user?.defaultConsole || readData("components.AppWorkspace", "initialState_4"))
  );

  // Sync state when the URL pathname changes (browser back/forward or router.push), adjusted during render.
  // A path this workspace wrote itself maps back to the open tab, so it never resets the chosen area or screen.
  const [seenPathname, setSeenPathname] = useState(null);
  if (pathname !== seenPathname) {
    setSeenPathname(pathname);
    if (pathname && pathname !== '/workspace' && pathname !== '/login') {
      const mapped = routeMapping(pathname, typeof window !== 'undefined' ? window.location.search : '');
      if (mapped && (mapped.tab !== activeTab || (mapped.sub && mapped.sub !== activeSubFeature))) {
        setActiveTab(mapped.tab);
        setActiveDomain(mapped.domain);
        setActiveSubFeature(mapped.sub);
        setShowCatalog(false);
      }
    }
  }

  // Opened on an old /documents link (or a session saved on that screen): Core HR with the library over it.
  useEffect(() => {
    if (startsInLibrary.current) openDocuments();
  }, []);

  // Persist nav state to sessionStorage on every navigation change
  useEffect(() => {
    if (!user) return;
    try {
      sessionStorage.setItem(NAV_STATE_KEY, JSON.stringify({
        owner: navOwner,
        activeDomain,
        activeSubFeature,
        activeTab,
        activeConsole,
      }));
    } catch { /* Storage unavailable */ }
  }, [activeDomain, activeSubFeature, activeTab, activeConsole, user, navOwner]);

  // Cleanly reflect active module in browser URL
  const urlSyncedRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !activeTab) return;
    const tabToPath = {
      people_core: '/people',
      leaves: '/leave',
      attendance: '/attendance',
      payroll: '/payroll',
      onboarding: '/onboarding',
      team: '/organization',
      recruitment: '/recruitment',
      performance: '/performance',
      learning: '/learning',
      experience: '/experience',
      settings: '/settings',
      integrations: '/integrations',
      compliance: '/compliance',
      access_control: '/access_control',
      analytics: '/analytics',
      helpdesk: '/helpdesk',
      contract_workforce: '/contract_workforce',
      documents: '/documents',
      platform_companies: '/platform',
      platform_company_users: '/platform?view=users',
      demo_data: '/platform/demo-data',
      platform_master_data: '/platform/master-data',
      dashboard: '/workspace',
    };
    // Leaving a platform console view must not leave a stale /platform URL behind.
    const modulePath = tabToPath[activeTab];
    // Include the open screen so the address names the page actually shown (/payroll/payslips, not /payroll).
    const screen = modulePath && modulePath !== '/workspace' && !modulePath.includes('?') && activeSubFeature && /^[a-z0-9_]+$/i.test(activeSubFeature)
      ? `${modulePath}/${activeSubFeature}` : modulePath;
    const targetUrl = screen ?? (window.location.pathname.startsWith('/platform') ? '/workspace' : undefined);
    if (targetUrl && `${window.location.pathname}${window.location.search}` !== targetUrl && window.location.pathname !== '/login') {
      // The first address of a visit replaces the entry; later screen changes push, so the browser Back button returns
      // to the previous screen (the pathname sync above maps it back to the screen).
      if (urlSyncedRef.current) window.history.pushState(null, '', targetUrl);
      else window.history.replaceState(null, '', targetUrl);
    }
    urlSyncedRef.current = true;
  }, [activeTab, activeSubFeature]);

  useEffect(() => {
    const compact = window.matchMedia('(max-width: 960px)');
    const closeOnCompact = () => { if (compact.matches) setIsRightNavOpen(false); };
    compact.addEventListener('change', closeOnCompact);
    return () => compact.removeEventListener('change', closeOnCompact);
  }, []);
  
  // Mutually exclusive drawer manager ('chat' | null)
  const [activeFloatingDrawer, setActiveFloatingDrawer] = useState(null);
  const isChatPanelOpen = activeFloatingDrawer === 'chat';

  // A saved or role-default console the server does not serve this member (tenant/entitlements `cockpits`) moves to
  // the member's own landing console, so neither the dashboard nor its breadcrumb names a cockpit they cannot open.
  // Consoles served as a cockpit or as a dashboard board (tenant/entitlements `cockpits` + `boards`).
  const serverCockpits = Array.isArray(tenantAccess?.cockpits)
    ? [...tenantAccess.cockpits, ...(Array.isArray(tenantAccess?.boards) ? tenantAccess.boards : [])]
    : null;
  const landingConsole = tenantAccess?.defaultConsole ?? null;
  // Adjusted during render (not in an effect); it settles after one update because the landing console is allowed.
  const refusedCode = String(activeConsole || '').toUpperCase();
  if (serverCockpits && landingConsole && serverCockpits.includes(String(landingConsole).toUpperCase())
    && /^S\d+$/.test(refusedCode) && !serverCockpits.includes(refusedCode)) {
    setActiveConsole(landingConsole);
    if (activeTab === 'dashboard') setActiveSubFeature(String(landingConsole).toLowerCase());
  }

  // The navigate_tab listener is registered once; it reads the current console through this ref.
  const activeConsoleRef = useRef(activeConsole);
  useEffect(() => { activeConsoleRef.current = activeConsole; }, [activeConsole]);

  // Handle switching consoles (connected across TopNav, MainWorkspace, DualPaneNav, and RightSubNav)
  const handleSelectConsole = (consoleId) => {
    setActiveConsole(consoleId);
    setActiveTab('dashboard');
    setActiveDomain('dashboard');
    setActiveSubFeature(consoleId.toLowerCase());
    setShowCatalog(false);
  };

  // Dual-Pane Navigation Modal state (Modules Left, Sub-modules Right)
  const [isModulesOpen, setIsModulesOpen] = useState(false);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const [isCtcModalOpen, setIsCtcModalOpen] = useState(false);
  const [ctcModalData, setCtcModalData] = useState(null);
  const [isBulkUploadOpen, setIsBulkUploadOpen] = useState(false);

  useKeyboardShortcut('m', () => setIsModulesOpen(prev => !prev), Boolean(user));
  useKeyboardShortcut('v', () => setIsCopilotOpen(prev => !prev), Boolean(user));

  // Global event listeners (used by openAccessControl, voice, CTC exception, bulk upload)
  useEffect(() => {
    const handleCustomNav = (e) => {
      if (e.detail) {
        const target = String(e.detail);
        const mapped = ROUTE_MODULE_MAP[target.toLowerCase()];
        // A menu item id (e.g. leave_requests from the assistant) opens exactly as a menu click would.
        const owner = getNavigationDomains().find((domain) => domain.groups.some((group) => group.items.some((item) => item.id === target)));
        if (mapped) {
          setActiveTab(mapped.tab);
          setActiveDomain(mapped.domain);
          setActiveSubFeature(mapped.sub);
        } else if (owner) {
          setActiveDomain(owner.id);
          setPendingSubFeature(target);
        } else {
          setActiveTab(target);
          // The dashboard's page is the active console, so the breadcrumb never keeps the previous screen.
          if (target === 'dashboard') { setActiveDomain('dashboard'); setActiveSubFeature(String(activeConsoleRef.current || '').toLowerCase()); }
          if (target === 'access_control' || target === 'settings') {
            setActiveDomain('platform');
          }
        }
        setShowCatalog(false);
      }
    };
    const handleVoiceNav = () => {
      setIsCopilotOpen(true);
    };
    const handleCtcException = (e) => {
      setCtcModalData(e.detail || null);
      setIsCtcModalOpen(true);
    };
    const handleBulkUpload = () => setIsBulkUploadOpen(true);

    window.addEventListener('nucleus:navigate_tab', handleCustomNav);
    window.addEventListener('nucleus:voice_navigation', handleVoiceNav);
    window.addEventListener('nucleus:open_copilot', handleVoiceNav);
    window.addEventListener('nucleus:open_ctc_exception', handleCtcException);
    window.addEventListener('nucleus:open_bulk_upload', handleBulkUpload);

    return () => {
      window.removeEventListener('nucleus:navigate_tab', handleCustomNav);
      window.removeEventListener('nucleus:voice_navigation', handleVoiceNav);
      window.removeEventListener('nucleus:open_copilot', handleVoiceNav);
      window.removeEventListener('nucleus:open_ctc_exception', handleCtcException);
      window.removeEventListener('nucleus:open_bulk_upload', handleBulkUpload);
    };
  }, []);

  const toggleDrawer = (drawerType) => {
    setActiveFloatingDrawer((prev) => (prev === drawerType ? null : drawerType));
  };

  if (isLoading && !shellReady) return <div className={styles.loading}>{readData("components.AppWorkspace", "copy_5")}</div>;

  if (!user) {
    return <LoginView />;
  }

  const canUseAIAssistant = isModuleAllowed('analytics', user.role, user.id || user.email);
  const canUseTeamMessages = isModuleAllowed('team', user.role, user.id || user.email);

  // Handle selecting a domain (header modules launcher, catalog, deep links)
  const handleSelectDomain = (domainId) => {
    if (domainId === 'documents') {
      setShowCatalog(false);
      openDocuments();
      return;
    }
    setActiveDomain(domainId);
    if (domainId === 'dashboard') {
      setShowCatalog(false);
      setActiveTab('dashboard');
      setActiveSubFeature(activeConsole.toLowerCase());
      return;
    }
    if (domainId === 'documents') {
      setShowCatalog(false);
      setActiveTab('documents');
      setActiveSubFeature('document_vault');
      return;
    }

    // Default tab per domain matching 6 Primary Categories
    const domainDefaults = {
      core_hr: { tab: 'people_core', sub: 'core_people' },
      people: { tab: 'people_core', sub: 'core_people' },
      talent: { tab: 'recruitment', sub: 'talent_ats' },
      payroll_finance: { tab: 'payroll', sub: 'payroll_global' },
      payroll: { tab: 'payroll', sub: 'payroll_global' },
      workforce_ops: { tab: 'attendance', sub: 'ops_rosters' },
      analytics_ai: { tab: 'analytics', sub: 'analytics_exec' },
      analytics: { tab: 'analytics', sub: 'analytics_exec' },
      platform: { tab: 'settings', sub: 'platform_integrations' },
      settings: { tab: 'settings', sub: 'platform_integrations' }
    };

    const target = domainDefaults[domainId] || { tab: 'dashboard', sub: '' };
    setActiveTab(target.tab);
    setActiveSubFeature(target.sub);
    setShowCatalog(false);
    setIsRightNavOpen(true);
  };

  // Toggle Feature Catalog view
  const handleToggleCatalog = () => {
    setShowCatalog((prev) => !prev);
  };

  // Handle selecting a catalog screen (new menu, search, deep links)
  const handleSelectSubFeature = (subFeatureId) => {
    // The document library opens as a modal over whatever screen is open.
    if (DOCUMENT_LIBRARY_IDS.has(subFeatureId)) {
      setShowCatalog(false);
      openDocuments();
      return;
    }

    setActiveSubFeature(subFeatureId);
    setShowCatalog(false);

    // AI Copilot special action
    if (subFeatureId === 'analytics_copilot') {
      setActiveFloatingDrawer('ai');
      return;
    }

    // MultipliersKraft Consoles (s1 through s11)
    if (/^s(1[01]|[1-9])$/i.test(subFeatureId)) {
      handleSelectConsole(subFeatureId.toUpperCase());
      return;
    }

    // Catalog route first, then family rules, then operational modules (src/lib/workspace-view-resolver.ts).
    const item = getNavigationDomains().flatMap(domain => domain.groups.flatMap(group => group.items)).find(entry => entry.id === subFeatureId);
    const target = resolveNavigationTarget(subFeatureId, { item, isOperationalModule: (id) => Boolean(getOperationalModule(id)) });
    if (target.kind === 'route') { router.push(target.href); return; }
    setActiveTab(target.tab);
  };

  // New navigation (design/nucleus-navigation-redesign.html): side bar menus → category bar → mega-menu screens. Each
  // screen opens existing catalog screens through the same handlers as before, so every link lands where it did.
  const located = locateScreen(menus, activeDomain, activeTab === 'dashboard' ? activeConsole.toLowerCase() : activeSubFeature);
  const activeMenu = menus.find((menu) => menu.id === (located?.menu.id ?? chosenMenuId)) ?? null;
  const openMenuItem = (item) => {
    setActiveDomain(item.domain);
    handleSelectSubFeature(item.id);
    requestNavDrawer(false);
  };
  const selectMenu = (menu) => {
    setChosenMenuId(menu.id);
    const first = menu.categories[0]?.screens[0]?.items[0];
    if (first) openMenuItem(first);
  };

  if (pendingSubFeature) {
    setPendingSubFeature(null);
    handleSelectSubFeature(pendingSubFeature);
  }

  // Handle selecting a feature card from CatalogGridView
  const handleSelectCatalogFeature = (targetTab, domain, itemId) => {
    if (itemId) {
      setActiveDomain(domain); setShowCatalog(false); handleSelectSubFeature(itemId); return;
    }
    setActiveTab(targetTab);
    if (domain) {
      setActiveDomain(domain);
    }
    setActiveSubFeature(targetTab);
    setShowCatalog(false);
  };

  // Handle search input changes in TopNav
  // Typing only updates the query: results appear in the header's dropdown (from SEARCH_MIN_CHARS characters), the
  // page underneath is not swapped for the catalog, so the input keeps focus and the caret stays after the last character.
  const handleSearchChange = (query) => {
    setSearchQuery(query);
  };

  const isDashboard = activeTab === 'dashboard';
  // Screens that stand alone: no list of screens beside them.
  const isSingleScreen = isDashboard;
  // Redesigned modules laid out to fit the viewport: their tables scroll, the page does not.
  const workspaceNavModule = WORKSPACE_NAV_MODULES[activeSubFeature];
  const fitsViewport = Boolean(workspaceNavModule && FIT_MODULES.has(workspaceNavModule) && !showCatalog);

  // Opens a navigation item (navigation.catalog.json id) the same way the menus do.
  const openNavItem = (navId) => {
    // The document library opens over the current screen and leaves the menu where it is.
    if (DOCUMENT_LIBRARY_IDS.has(navId)) { handleSelectSubFeature(navId); return; }
    const target = navTarget(navId);
    handleSelectSubFeature(navId);
    if (target) setActiveDomain(target.domain);
    setShowCatalog(false);
  };

  // The view's module (from the tab) and, when the selected navigation item opens this view, the
  // sub-module or feature behind that item. Either being outside the organisation's plan blocks it.
  // Page heading = the menu item that opened this screen (only while that item's view is the one shown).
  const navItem = getNavigationDomains().flatMap((domain) => domain.groups.flatMap((group) => group.items)).find((item) => item.id === activeSubFeature);
  const navPageTitle = navItem && resolveWorkspaceTab(navItem.id, { item: navItem, isOperationalModule: (id) => Boolean(getOperationalModule(id)) }) === activeTab
    ? t(navItem.label) : null;
  const navTargetTab = getNavigationDomains().flatMap((domain) => domain.groups.flatMap((group) => group.items))
    .find((item) => item.id === activeSubFeature)?.targetTab;
  // Platform tabs are gated by the platform role alone (the server enforces it); never by a company's plan.
  const blockedKey = bypassesTenantPlan(activeTab, user, tenantAccess) ? null : [entitlementForTab(activeTab), navTargetTab === activeTab ? entitlementForNavItem(activeSubFeature) : null]
    .find((key) => key && !isEntitled(key)) ?? null;

  return (
    <div ref={workspaceRef} className={styles.mainContainer} data-workspace-module={activeTab} data-workspace-console={activeConsole}>
      {/* Pulse frame: sticky header / (left rail | page | right rail) / sticky footer */}
        {/* 2. Clean Top Header: Global Search, Theme, Quick Actions, Profile, Modules Launcher, Console Switcher & Sub-Nav Toggle */}
        {shellRedesigned ? (
          <TopBar
            searchQuery={searchQuery}
            onSearchChange={handleSearchChange}
            onTabChange={(tab, domain, sub) => {
              setActiveTab(tab);
              if (domain) setActiveDomain(domain);
              else if (tab === 'dashboard') setActiveDomain('dashboard');
              if (sub) setActiveSubFeature(sub);
              setShowCatalog(false);
            }}
            openNav={openNavItem}
            onOpenAssistant={canUseAIAssistant ? () => setIsCopilotOpen((prev) => !prev) : undefined}
            onToggleMessages={canUseTeamMessages ? () => toggleDrawer('chat') : undefined}
            assistantOpen={isCopilotOpen}
            messagesOpen={isChatPanelOpen}
            onOpenModules={() => setIsModulesOpen(true)}
            onShowScreens={!isSingleScreen && !isRightNavOpen ? () => setIsRightNavOpen(true) : undefined}
          />
        ) : (
        <TopNav
          activeTab={activeTab}
          onTabChange={(tab, domain, sub) => {
            setActiveTab(tab);
            if (domain) setActiveDomain(domain);
            else if (tab === 'dashboard') setActiveDomain('dashboard');
            if (sub) setActiveSubFeature(sub);
            setShowCatalog(false);
          }}
          searchQuery={searchQuery}
          onSearchChange={handleSearchChange}
          isRightNavOpen={isRightNavOpen}
          onToggleRightNav={() => setIsRightNavOpen((prev) => !prev)}
          onToggleModules={() => setIsModulesOpen((prev) => !prev)}
          isModulesOpen={isModulesOpen}
          activeConsole={activeConsole}
          onSelectConsole={handleSelectConsole}
          onToggleMessages={canUseTeamMessages ? () => toggleDrawer('chat') : undefined}
          isMessagesOpen={isChatPanelOpen}
          onOpenNav={openNavItem}
        />
        )}


        {/* 3. Center Workspace + Contextual Right Sub-Navigation */}
        <div className={styles.bodyLayout}>
        {/* 1. Sleek Left Vertical Icon Dock (Side Nav - Always Present) */}
        {/* Below 768px the rail and the screen list open together as an off-canvas drawer */}
        <NavDrawer>
        <SideRail menus={menus} activeMenuId={activeMenu?.id ?? null} onSelectMenu={selectMenu} catalog={{ open: showCatalog, onToggle: () => { handleToggleCatalog(); requestNavDrawer(false); } }} />
        <DemoViewAs placement="drawer" />
        </NavDrawer>

          <div className={menuStyles.content}>
          {/* Sub-menu bar: top of the content column, right of the side menu (design .content); only the page below it changes */}
          <SubMenuBar
            menu={activeMenu}
            activeCategoryId={located?.category.id ?? null}
            activeScreenId={located?.screen.id ?? null}
            activeItemId={activeTab === 'dashboard' ? activeConsole.toLowerCase() : activeSubFeature}
            onOpenItem={openMenuItem}
          />
          <main
            className={styles.workspaceZone}
            id="main-content"
            role="main"
            aria-label={readData("components.AppWorkspace", "attribute_6")}
            data-fit={fitsViewport && !blockedKey ? 'true' : undefined}
          >
            <AlertBanner />
            {/* Warnings and alerts on the person's own record and their team's, after signing in */}
            <FlagNotices />
            {blockedKey ? (
              <ModuleNotEnabled
                label={entitlementLabel(blockedKey)}
                tenantName={tenantAccess?.tenant?.name}
                onBack={() => { setActiveTab('dashboard'); setActiveDomain('dashboard'); }}
              />
            ) : (
            <NavPageTitleContext.Provider value={navPageTitle}>
            <MainWorkspace
              activeTab={activeTab}
              activeSubFeature={activeSubFeature}
              onTabChange={(tab, domain, sub) => {
                if (tab === 'dashboard' && sub && /^s(1[01]|[1-9])$/i.test(sub)) {
                  handleSelectConsole(sub.toUpperCase());
                  return;
                }
                setActiveTab(tab);
                if (domain) setActiveDomain(domain);
                else if (tab === 'dashboard') setActiveDomain('dashboard');
                if (sub) setActiveSubFeature(sub);
                setShowCatalog(false);
              }}
              showCatalog={showCatalog}
              onToggleCatalog={handleToggleCatalog}
              activeDomain={activeDomain}
              onSelectDomain={handleSelectDomain}
              searchQuery={searchQuery}
              activeConsole={activeConsole}
              onSelectConsole={handleSelectConsole}
              onOpenNav={openNavItem}
            />
            </NavPageTitleContext.Provider>
            )}
          </main>
          </div>

        </div>

        <footer className={styles.pulseFooter} role="contentinfo">
          <span className={styles.pulseFooterStatus} data-online={online ? "true" : "false"} role="status"><i aria-hidden="true" />{online ? t("components.AppWorkspace.text_footer_connected", "Online") : t("components.AppWorkspace.text_footer_offline", "Offline")}</span>
          <DemoViewAs />
          <span>{t("components.AppWorkspace.text_footer_engine", "Nucleus Suite")}</span>
        </footer>

      {/* Document library modal, opened by openDocuments() from anywhere */}
      <DocumentsModal />

      {/* Dual-Pane Navigation Modal (Modules on Left, Sub-modules on Right) */}
      <DualPaneNav
        isOpen={isModulesOpen}
        onClose={() => setIsModulesOpen(false)}
        activeTab={activeTab}
        activeConsole={activeConsole}
        onSelectConsole={handleSelectConsole}
        onSelectTab={(targetTab, domainId, subId) => {
          handleSelectSubFeature(subId || targetTab);
          if (domainId && !DOCUMENT_LIBRARY_IDS.has(subId || targetTab)) setActiveDomain(domainId);
          setShowCatalog(false);
          setIsModulesOpen(false);
        }}
      />

      {/* Single punch control (real attendance API) */}
      {/* Punching needs an employee record; accounts without one (e.g. platform admins) get no punch control. */}
      {user?.employeeId && <AttendanceFAB />}

      {/* Floating Overlay Layer for Chat */}
      {isChatPanelOpen && (
        <div className={styles.floatingOverlayLayer} aria-live="polite">
          <ChatPanel onClose={() => setActiveFloatingDrawer(null)} />
        </div>
      )}

      {/* Redesigned shell: the assistant pill (bottom centre, movable), floating card or right-docked panel */}
      {shellRedesigned && canUseAIAssistant && (
        <AssistantDock
          open={isCopilotOpen}
          onOpenChange={setIsCopilotOpen}
          activeTab={activeTab}
          onNavigate={(tab) => { setActiveTab(tab); setShowCatalog(false); }}
        />
      )}

      {/* Revolutionary Multimodal Neural HUD */}
      {canUseAIAssistant && <QuantumCopilot
        isOpen={isCopilotOpen}
        onClose={() => setIsCopilotOpen(false)}
        shortcutEnabled={!shellRedesigned}
        activeCompanyId={activeCompanyId}
        activeSub={activeSubFeature}
        activeDomain={activeDomain}
        activeTab={activeTab}
        onNavigate={(tab, domain, sub) => {
          setActiveTab(tab);
          if (domain) setActiveDomain(domain);
          if (sub) setActiveSubFeature(sub);
          setShowCatalog(false);
        }}
      />}

      {/* The document library (Core HR menu, employee profiles, quick actions) */}

      {/* Talent CTC Exception Approval Modal */}
      <CtcExceptionModal
        isOpen={isCtcModalOpen}
        onClose={() => setIsCtcModalOpen(false)}
        requestData={ctcModalData}
      />

      {/* Enterprise Bulk Data Upload Modal */}
      <DataImportModal
        isOpen={isBulkUploadOpen}
        onClose={() => setIsBulkUploadOpen(false)}
      />

      {/* Global Toast Notifications */}
      <div className={toastStyles.toastContainer} role="region" aria-live="polite" aria-label={t('components.Workspace.Toast.regionLabel', 'Notifications')}>
        {toasts.map(t => (
          <Toast key={t.id} {...t} onClose={removeToast} />
        ))}
      </div>
    </div>
  );
};

export default function Home() {
    const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <HRMSProvider key={user?.email || readData("components.AppWorkspace", "fallback_1")}>
      <AppContent />
    </HRMSProvider>
  );
}

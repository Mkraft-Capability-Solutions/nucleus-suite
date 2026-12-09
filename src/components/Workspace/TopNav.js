"use client";
import { isTenantlessPlatformOperator } from '@/lib/platform-operator';
import Image from "next/image";
import NotificationBell from '@/components/Notifications/NotificationBell';
import ChatBubbleOutline from '@mui/icons-material/ChatBubbleOutline';
import SettingsOutlined from '@mui/icons-material/MiscellaneousServicesOutlined';
import Hub from '@mui/icons-material/CableOutlined';
import Tune from '@mui/icons-material/DisplaySettingsOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import MoreVert from '@mui/icons-material/MoreVert';
import AccessShield from '@mui/icons-material/SecurityOutlined';
import { NucleusLockup } from '@/features/theming/nucleus-lockup';
import Link from 'next/link';
import { useTranslation } from '@/context/I18nContext';

import NextImage from 'next/image';

import { readData } from '../../services/workspace-data.mjs';

import React, { useState, useRef, useEffect } from 'react';
import { useFittingPlaceholder } from '@/components/Common/useFittingPlaceholder';
import Plus from '@mui/icons-material/Add';
import Mic from '@mui/icons-material/Mic';
import Search from '@mui/icons-material/Search';
import Sparkles from '@mui/icons-material/TipsAndUpdatesOutlined';
import Settings from '@mui/icons-material/AccountCircleOutlined';
import PlatformConsole from '@mui/icons-material/DnsOutlined';
import CreditCard from '@mui/icons-material/WalletOutlined';
import Calendar from '@mui/icons-material/TodayOutlined';
import Briefcase from '@mui/icons-material/WorkHistoryOutlined';
import ChevronDown from '@mui/icons-material/ExpandMore';
import Check from '@mui/icons-material/Check';
import Payslip from '@mui/icons-material/ReceiptLongOutlined';
import FolderOpen from '@mui/icons-material/FolderOpenOutlined';
import TeamDirectory from '@mui/icons-material/ContactsOutlined';
import HelpOutline from '@mui/icons-material/HelpOutlineOutlined';
import LogOut from '@mui/icons-material/Logout';
import LayoutGrid from '@mui/icons-material/AppsOutlined';
import ShieldCheck from '@mui/icons-material/GppGoodOutlined';
import Api from '@mui/icons-material/Api';
import { useAuth } from '@/context/AuthContext';
import { useHRMS } from '@/context/HRMSContext';
import styles from './TopNav.module.css';
import AppearanceToggle from '@/components/AppearanceToggle';
import LanguageSelector from '@/components/LanguageSelector';
import EntitySwitcher from '@/components/Workspace/EntitySwitcher';
import { NeuralSonicBeacon } from '@/components/AI/NeuralSonicBeacon';
import { avatarDataUri, personPhoto } from "@/lib/avatar";
import MobileNav from '@/components/Navigation/mobile/MobileNav';
import { domainForTab, itemForTab } from '@/components/Navigation/mobile/mobile-nav';
import { getNavigationDomains } from '@/lib/workspace-navigation';
import { stripConsoleCode } from '@/lib/display-codes';

const ROLE_TO_DEFAULT_CONSOLE = readData("components.Workspace.TopNav", "ROLE_TO_DEFAULT_CONSOLE_1");

const ROLE_PERMITTED_CONSOLES = readData("components.Workspace.TopNav", "ROLE_PERMITTED_CONSOLES_2");

const ALL_CONSOLES = readData("components.Workspace.TopNav", "ALL_CONSOLES_3");

/** Header search: no request (and no dropdown) until this many characters, then one request per pause in typing. */
const SEARCH_MIN_CHARS = 3;
const SEARCH_DEBOUNCE_MS = 300;

const TopNav = ({
    activeTab,
    onTabChange,
    searchQuery = '',
    onSearchChange,
    isRightNavOpen = true,
    onToggleRightNav,
    onToggleModules,
    isModulesOpen = false,
    activeConsole = readData("components.Workspace.TopNav", "defaultValue_1"),
    onSelectConsole,
    onToggleMessages,
    isMessagesOpen = false,
    onToggleNavDrawer,
    isNavDrawerOpen = false,
    onOpenNav
}) => {
  const { t } = useTranslation();
    const { t: translateText } = useTranslation();
    const search = useFittingPlaceholder(readData("components.Workspace.TopNav", "TopNav_placeholder_13"), t("common.search", "Search..."));

    const { user, logout, openAccessControl, isConsoleAllowed, isModuleAllowed, tenantAccess } = useAuth();
    const { showToast } = useHRMS();
    const userRole = user?.role || readData("components.Workspace.TopNav", "fallback_1");
    const tenantlessOperator = isTenantlessPlatformOperator(user, tenantAccess);
    // Role names come from the database (API `roleLabel` / `roles`); the persona key is for access decisions only and is never shown.
    const roleLabel = user?.roleLabel || '';
    const otherRoles = (user?.roles || []).slice(1);

    // Role-Based Access Control (RBAC) filtering for consoles
    const permittedConsoleIds = tenantlessOperator ? [] : (ROLE_PERMITTED_CONSOLES[userRole] || readData("components.Workspace.TopNav", "permittedConsoleIds_4"))
        .filter((consoleId) => isConsoleAllowed(consoleId, userRole, user?.id || user?.email));
    const permittedConsoles = ALL_CONSOLES.filter(c => permittedConsoleIds.includes(c.id));
    const effectiveConsoleId = permittedConsoleIds.includes(activeConsole) ? activeConsole : (ROLE_TO_DEFAULT_CONSOLE[userRole] || readData("components.Workspace.TopNav", "fallback_2"));
    const currentConsoleConfig = ALL_CONSOLES.find(c => c.id === effectiveConsoleId) || ALL_CONSOLES[0];

    const [showQuickActions, setShowQuickActions] = useState(false);
    const [showProfileMenu, setShowProfileMenu] = useState(false);
    const [showConsoleMenu, setShowConsoleMenu] = useState(false);
    const [showSettingsMenu, setShowSettingsMenu] = useState(false);
    const [searchResults, setSearchResults] = useState([]);
    const [isSearching, setIsSearching] = useState(false);
    const [showSearchDropdown, setShowSearchDropdown] = useState(false);
    // Compact widths: secondary header controls live in an overflow ("more") panel.
    const [showOverflow, setShowOverflow] = useState(false);
    // Below 1024px the "more" button opens the labelled bottom sheet (MobileNav) instead of the inline panel.
    const [moreSheetOpen, setMoreSheetOpen] = useState(false);
    const overflowRef = useRef(null);
    const moreBtnRef = useRef(null);

    const quickActionsRef = useRef(null);
    const profileRef = useRef(null);
    const consoleRef = useRef(null);
    const settingsRef = useRef(null);
    const searchDropdownRef = useRef(null);

    // Real-time debounced search across modules and employees
    useEffect(() => {
        if (!searchQuery || searchQuery.trim().length < SEARCH_MIN_CHARS) {
            setSearchResults([]);
            setShowSearchDropdown(false);
            return;
        }
        const timer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const res = await fetch(`/api/v1/search?q=${encodeURIComponent(searchQuery.trim())}`);
                if (res.ok) {
                    const json = await res.json();
                    setSearchResults(json.data || []);
                    setShowSearchDropdown(true);
                }
            } catch (e) {
                console.warn('Search query notice:', e);
            } finally {
                setIsSearching(false);
            }
        }, SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    // Auto-close dropdowns when clicking outside
    useEffect(() => {
        const handleClickOutside = (e) => {
            if (profileRef.current && !profileRef.current.contains(e.target)) {
                setShowProfileMenu(false);
            }
            if (quickActionsRef.current && !quickActionsRef.current.contains(e.target)) {
                setShowQuickActions(false);
            }
            if (consoleRef.current && !consoleRef.current.contains(e.target)) {
                setShowConsoleMenu(false);
            }
            if (settingsRef.current && !settingsRef.current.contains(e.target)) {
                setShowSettingsMenu(false);
            }
            if (searchDropdownRef.current && !searchDropdownRef.current.contains(e.target)) {
                setShowSearchDropdown(false);
            }
            const inOverflow = overflowRef.current?.contains(e.target) || moreBtnRef.current?.contains(e.target);
            // MUI menus (theme picker) render in a portal; a click there must not close the panel under it.
            if (!inOverflow && !e.target.closest?.('.MuiPopover-root, .MuiMenu-root')) setShowOverflow(false);
        };
        const handleEscape = (e) => {
            if (e.key !== 'Escape') return;
            setShowOverflow((open) => {
                if (open) moreBtnRef.current?.focus();
                return false;
            });
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('keydown', handleEscape);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('keydown', handleEscape);
        };
    }, []);

    const quickActions = [
        { ...readData("components.Workspace.TopNav", "quickActions_fields_5"), icon: Briefcase, ...readData("components.Workspace.TopNav", "quickActions_fields_6") },
        { ...readData("components.Workspace.TopNav", "quickActions_fields_7"), icon: Calendar, ...readData("components.Workspace.TopNav", "quickActions_fields_8") },
        { ...readData("components.Workspace.TopNav", "quickActions_fields_9"), icon: CreditCard, ...readData("components.Workspace.TopNav", "quickActions_fields_10") },
        { ...readData("components.Workspace.TopNav", "quickActions_fields_11"), icon: Sparkles, ...readData("components.Workspace.TopNav", "quickActions_fields_12") },
    ].filter((action) => isModuleAllowed(action.id, userRole, user?.id || user?.email));

    const actorKey = user?.id || user?.email;
    const isAdmin = ['SUPER_ADMIN', 'ADMIN'].includes(userRole);
    const settingsItems = [
        isAdmin && isModuleAllowed('settings', userRole, actorKey) && { id: 'access', tab: 'access_control', domain: 'platform', icon: AccessShield, tone: 'toneCyan', label: t("components.Workspace.TopNav.text_access_control", "Access control"), hint: t("components.Workspace.TopNav.text_access_control_hint", "Roles, scopes and approvals") },
        isAdmin && isModuleAllowed('integrations', userRole, actorKey) && { id: 'integrations', tab: 'integrations', domain: 'platform', icon: Hub, tone: 'toneMint', label: t("components.Workspace.TopNav.text_integrations", "Integrations"), hint: t("components.Workspace.TopNav.text_integrations_hint", "Payroll, ERP and calendars") },
        isModuleAllowed('settings', userRole, actorKey) && { id: 'preferences', tab: 'settings', domain: 'platform', icon: Tune, tone: 'toneAmber', label: t("components.Workspace.TopNav.text_preferences", "Preferences"), hint: t("components.Workspace.TopNav.text_preferences_hint", "Language, theme and defaults") },
    ].filter(Boolean);

    // Opens a workspace tab from the profile menu and closes the menu.
    const openFromMenu = (tab, domain, sub) => {
        if (onTabChange) onTabChange(tab, domain, sub);
        setShowProfileMenu(false);
    };

    const handleQuickAction = (tab) => {
        onTabChange(tab);
        setShowQuickActions(false);
    };

    // The drawer (AppWorkspace) reports its state so the menu button's aria-expanded stays true.
    const [drawerOpen, setDrawerOpen] = useState(false);
    useEffect(() => {
        const onState = (event) => setDrawerOpen(Boolean(event?.detail?.open));
        window.addEventListener('nucleus:nav-drawer-state', onState);
        return () => window.removeEventListener('nucleus:nav-drawer-state', onState);
    }, []);

    const handleLogout = () => {
        setShowProfileMenu(false);
        logout();
        showToast(translateText("components.Workspace.TopNav", "text_25941aea4c"), translateText("components.Workspace.TopNav", "text_4d158fa9e7"), 'info');
    };

    // Compact top bar title: the open screen (catalog item), else its module, else the dashboard.
    const navDomains = getNavigationDomains();
    const screenItem = activeTab && activeTab !== 'dashboard' ? itemForTab(navDomains, activeTab) : null;
    const dashboardTitle = activeTab === 'dashboard' ? currentConsoleConfig?.title : null;
    const screenTitle = stripConsoleCode(translateText(dashboardTitle || screenItem?.label || domainForTab(navDomains, activeTab)?.label || currentConsoleConfig?.title || ''));

    return (
        <header className={styles.headerNav} role="banner">
            {/* Phones and small tablets: the module menu and screen list open as a drawer */}
            {(
                <button
                    type="button"
                    className={`${styles.iconBtn} ${styles.hue2} ${styles.navDrawerBtn}`}
                    onClick={() => (onToggleNavDrawer ? onToggleNavDrawer() : window.dispatchEvent(new CustomEvent('nucleus:toggle-nav-drawer')))}
                    aria-controls="workspace-nav-drawer"
                    aria-expanded={isNavDrawerOpen ?? drawerOpen}
                    aria-label={t("components.Workspace.TopNav.text_open_menu", "Menu")}
                    title={t("components.Workspace.TopNav.text_open_menu", "Menu")}
                >
                    <MenuIcon className={styles.icon22} />
                </button>
            )}
            {/* Brand: logo + product name, returns to the dashboard */}
            <button type="button" className={styles.pulseBrand} onClick={() => onTabChange && onTabChange('dashboard')} aria-label={t("components.Workspace.TopNav.text_brand_home", "Nucleus Suite home")}>
                <NucleusLockup size="sm" className={styles.pulseLockup} />
            </button>
            {screenTitle && <span className={styles.mobileTitle} title={screenTitle}>{screenTitle}</span>}
            {/* The organisation's own brand (tenant settings), shown next to the product brand */}
            {tenantAccess?.tenant?.brand?.logoLight && (
                <span className={styles.tenantBrand} title={tenantAccess.tenant.name}>
                    <Image unoptimized className={styles.tenantLogoLight} src={tenantAccess.tenant.brand.logoLight} alt={tenantAccess.tenant.name} width={112} height={28} />
                    <Image unoptimized className={styles.tenantLogoDark} src={tenantAccess.tenant.brand.logoDark || tenantAccess.tenant.brand.logoLight} alt="" aria-hidden="true" width={112} height={28} />
                </span>
            )}
            {/* Secondary controls: inline at wide widths (display: contents), an overflow panel on compact widths */}
            <div
                id="topnav-more"
                ref={overflowRef}
                className={`${styles.overflowZone} ${showOverflow ? styles.overflowOpen : ''}`}
                aria-label={t("components.Workspace.TopNav.text_more_actions", "More actions")}
                role="group"
            >
            {/* Left: Global Search Bar + Dual-Pane Modules Launcher */}
            <div className={styles.pulseSearchGroup}>
                <div className={styles.searchBarWrapper}>
                    <Search className={`${styles.searchIcon} ${styles.icon16}`} />
                    <input
                        type="text"
                        ref={search.ref}
                        placeholder={search.placeholder}
                        className={styles.searchInput}
                        value={searchQuery}
                        onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
                        onFocus={() => { if (searchResults.length > 0) setShowSearchDropdown(true); }}
                        aria-label={readData("components.Workspace.TopNav", "TopNav_aria-label_14")}
                    />
                    <div className={styles.cmdShortcut}>{readData("components.Workspace.TopNav", "TopNav_text_15")}</div>

                    {/* Real-Time ⌘K Autocomplete Dropdown */}
                    {showSearchDropdown && searchResults.length > 0 && (
                        <div
                            ref={searchDropdownRef} className={styles.dynPositionTop}
                        >
                            {searchResults.map((item, idx) => {
                                const badgeClass =
                                    item.type === 'form' ? styles.badgeForm
                                        : item.type === 'screen' ? styles.badgeScreen
                                            : item.type === 'document' ? styles.badgeDocument
                                                : item.type === 'employee' ? styles.badgeEmployee
                                                    : styles.badgeOther;

                                return (
                                    <div
                                        key={`${item.type}-${item.id}-${idx}`}
                                        onClick={() => {
                                            if (item.targetTab) {
                                                onTabChange(item.targetTab, item.domain, item.subFeature);
                                            } else if (item.type === 'employee') {
                                                onTabChange('people_core', 'workforce', item.id);
                                            } else if (item.type === 'document') {
                                                onTabChange('document_vault', 'core_hr', 'document_vault');
                                            }
                                            setShowSearchDropdown(false);
                                        }} className={styles.dynPaddingDisplay}
                                    >
                                        <div className={styles.dynMinWidthFlex}>
                                            <div className={styles.dynFontWeightFontSize}
                                            >
                                                {item.title}
                                            </div>
                                            <div className={styles.dynFontSizeColor}
                                            >
                                                {item.subtitle}
                                            </div>
                                        </div>
                                        <span
                                            className={`${styles.badge} ${badgeClass}`}
                                        >
                                            {item.tag || item.type.toUpperCase()}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Dual-Pane Navigator Launcher (⌘M) */}
                {onToggleModules && (
                    <button
                        className={`${styles.modulesBtn} ${isModulesOpen ? styles.modulesBtnActive : ''}`}
                        onClick={onToggleModules}
                        title={readData("components.Workspace.TopNav", "TopNav_title_16")}
                        aria-label={readData("components.Workspace.TopNav", "TopNav_aria-label_17")}
                    >
                        <LayoutGrid color="var(--signal)" className={styles.icon15} />
                        <span>{readData("components.Workspace.TopNav", "TopNav_text_18")}</span>
                        <span className={styles.modulesShortcut}>{readData("components.Workspace.TopNav", "TopNav_text_19")}</span>
                    </button>
                )}
            </div>

            {/* Center: Dedicated Dashboards & MultipliersKraft Consoles Selector */}
            {onSelectConsole && !tenantlessOperator && (
                <div ref={consoleRef} className={styles.pulseScope}>
                    <button
                        className={`${styles.consoleSelectorBtn} ${activeTab === 'dashboard' ? styles.consoleSelectorBtnActive : ''}`}
                        onClick={() => setShowConsoleMenu(!showConsoleMenu)}
                        title={readData("components.Workspace.TopNav", "TopNav_title_20")}
                        aria-label={readData("components.Workspace.TopNav", "TopNav_aria-label_21")}
                    >
                        <span className={styles.pulseDot} aria-hidden="true" />
                        <span className={styles.visuallyHidden}>{readData("components.Workspace.TopNav", "TopNav_text_22")}</span>
                        <span className={styles.consoleTitle}>{currentConsoleConfig.title}</span>
                        <ChevronDown className={`${styles.icon14} ${styles.chevronIcon} ${showConsoleMenu ? styles.chevronRotated : ''}`} />
                    </button>

                    {showConsoleMenu && (
                        <div className={styles.consoleDropdownMenu} role="menu">
                            <div className={styles.consoleDropdownHeader}>
                                <div className={styles.dynDisplayJustifyContent}>
                                    <span className={styles.dynFontWeightFontSize2}>{readData("components.Workspace.TopNav", "TopNav_text_23")}{permittedConsoles.length}{readData("components.Workspace.TopNav", "TopNav_text_24")}</span>
                                    <span className={`${styles.roleBadge} ${userRole === 'SUPER_ADMIN' ? styles.roleBadgeAdmin : ''}`}>
                                        {roleLabel}
                                    </span>
                                    {otherRoles.map((role) => (
                                        <span key={role.code} className={styles.profileRolePill}>{role.name}</span>
                                    ))}
                                </div>
                                <div className={styles.dynFontSizeColor2}>
                                    {roleLabel}
                                </div>
                            </div>
                            <div className={styles.consoleList}>
                                {permittedConsoles.map((c) => {
                                    const isSelected = effectiveConsoleId === c.id && activeTab === 'dashboard';
                                    return (
                                        <button
                                            key={c.id}
                                            className={`${styles.consoleItem} ${isSelected ? styles.consoleItemActive : ''}`}
                                            onClick={() => {
                                                onSelectConsole(c.id);
                                                if (onTabChange) onTabChange('dashboard', 'dashboard', c.id.toLowerCase());
                                                setShowConsoleMenu(false);
                                                showToast(translateText("components.Workspace.TopNav", "text_8290d65752"), translateText("components.Workspace.TopNav", "text_a00b1786e3", { value1: String(c.title), value2: String(c.id) }), 'info');
                                            }}
                                        >
                                            <div className={styles.consoleItemText}>
                                                <div className={styles.consoleItemTitle}>{c.title}</div>
                                                <div className={styles.consoleItemSub}>{c.persona}</div>
                                            </div>
                                            {isSelected && <Check color="var(--status-ok)" className={styles.icon14} />}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Active company of the group (multi-entity scope) */}
            <div className={styles.pulseScope}><EntitySwitcher /></div>

            {/* Right: Theme Toggle, Notifications, User Profile & Sub-Nav Toggle */}
            {/* The role is shown once, under the person's name in the profile menu (no loose role label here). */}

            <div className={styles.overflowActions}>
                <span className={`${styles.hueSlot} ${styles.hue6}`}><LanguageSelector /></span>
                <span className={`${styles.hueSlot} ${styles.hue7}`}><AppearanceToggle /></span>
                {/* Quick Action (+) */}
                {quickActions.length > 0 && <div ref={quickActionsRef} className={styles.menuAnchor}>
                    <button
                        className={`${styles.quickActionBtn} ${styles.hue3}`}
                        onClick={() => setShowQuickActions(!showQuickActions)}
                        title={readData("components.Workspace.TopNav", "TopNav_title_28")}
                        aria-label={readData("components.Workspace.TopNav", "TopNav_aria-label_29")}
                    >
                        <Plus className={styles.icon20} />
                    </button>
                    {showQuickActions && (
                        <div className={styles.dropdownMenu} role="menu">
                            {quickActions.map((action) => {
                                const Icon = action.icon;
                                return (
                                    <button key={action.id} className={styles.dropdownItem} onClick={() => handleQuickAction(action.id)}>
                                        <Icon color={action.iconColor} className={styles.icon16} /> {action.label}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>}

                {/* Messages (header only) */}
                {onToggleMessages && (
                    <button
                        type="button"
                        className={`${styles.iconBtn} ${styles.hue1} ${isMessagesOpen ? styles.iconBtnActive : ''}`}
                        onClick={onToggleMessages}
                        aria-expanded={isMessagesOpen}
                        title={t("components.Workspace.TopNav.text_messages", "Messages")}
                        aria-label={t("components.Workspace.TopNav.text_messages", "Messages")}
                    >
                        <ChatBubbleOutline className={styles.icon18} />
                    </button>
                )}

                {/* Settings: administration lives here (mockup gear menu) */}
                {settingsItems.length > 0 && (
                    <div ref={settingsRef} className={styles.menuAnchor}>
                        <button
                            type="button"
                            className={`${styles.iconBtn} ${styles.hue8} ${showSettingsMenu ? styles.iconBtnActive : ''}`}
                            onClick={() => setShowSettingsMenu((open) => !open)}
                            aria-haspopup="menu"
                            aria-expanded={showSettingsMenu}
                            title={t("components.Workspace.TopNav.text_settings", "Settings")}
                            aria-label={t("components.Workspace.TopNav.text_settings", "Settings")}
                        >
                            <SettingsOutlined className={styles.icon19} />
                        </button>
                        {showSettingsMenu && (
                            <div className={`${styles.dropdownMenu} ${styles.settingsMenu}`} role="menu" aria-label={t("components.Workspace.TopNav.text_settings", "Settings")}>
                                <div className={styles.menuHeading}>{t("components.Workspace.TopNav.text_administration", "Administration")}</div>
                                {settingsItems.map((item) => {
                                    const Icon = item.icon;
                                    return (
                                        <button key={item.id} type="button" role="menuitem" className={styles.settingsItem} onClick={() => { setShowSettingsMenu(false); onTabChange(item.tab, item.domain); }}>
                                            <span className={`${styles.settingsTile} ${styles[item.tone]}`}><Icon className={styles.icon18} /></span>
                                            <span className={styles.settingsText}>{item.label}<small>{item.hint}</small></span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

            </div>
            </div>

            <div className={styles.rightActions}>
                {/* Neural Sonic Beacon (Voice & Policy Intelligence) */}
                <span className={styles.beaconSlot}><NeuralSonicBeacon /></span>

                {/* Notification centre: notifications, compliance alerts and approvals in a slide-over drawer */}
                <span className={`${styles.hueSlot} ${styles.hue4}`}><NotificationBell buttonClassName={styles.iconBtn} /></span>

                <button
                    ref={moreBtnRef}
                    type="button"
                    className={`${styles.iconBtn} ${styles.moreBtn} ${moreSheetOpen ? styles.iconBtnActive : ''}`}
                    onClick={() => setMoreSheetOpen((open) => !open)}
                    aria-haspopup="dialog"
                    aria-expanded={moreSheetOpen}
                    aria-label={t("components.Workspace.TopNav.text_more_actions", "More actions")}
                    title={t("components.Workspace.TopNav.text_more_actions", "More actions")}
                >
                    <MoreVert className={styles.icon20} />
                </button>

                {/* User profile and account links */}
                <div ref={profileRef} className={styles.profileWrapper}>
                    <button
                        className={styles.profileBtn}
                        onClick={() => setShowProfileMenu(!showProfileMenu)}
                        aria-expanded={showProfileMenu}
                        aria-haspopup="true"
                        title={readData("components.Workspace.TopNav", "TopNav_title_37")}
                    >
                        <NextImage unoptimized width={48} height={48}
                            src={personPhoto(user?.avatar) || `${avatarDataUri(user?.name || readData("components.Workspace.TopNav", "fallback_3"))}`}
                            alt={user?.name || readData("components.Workspace.TopNav", "fallback_4")}
                            className={`${styles.avatar} ${styles.avatarDynObjectFit}`}
                            onError={(e) => {
                                e.target.onerror = null;
                                e.target.src = `${avatarDataUri(user?.name || readData("components.Workspace.TopNav", "fallback_5"))}`;
                            }}
                        />
                        <div className={styles.userTextCol}>
                            <span className={styles.userNameText}>{user?.name || readData("components.Workspace.TopNav", "fallback_6")}</span>
                            <span className={styles.userRoleSub}>{roleLabel}</span>
                        </div>
                        <ChevronDown className={`${styles.icon14} ${styles.chevronIcon} ${showProfileMenu ? styles.chevronRotated : ''}`} />
                    </button>

                    {showProfileMenu && (
                        <div className={styles.profileDropdown} role="menu">
                            {/* Profile Header */}
                            <div className={styles.profileHeader}>
                                <NextImage unoptimized width={48} height={48}
                                    src={personPhoto(user?.avatar) || `${avatarDataUri(user?.name || readData("components.Workspace.TopNav", "fallback_7"))}`}
                                    alt={readData("components.Workspace.TopNav", "TopNav_alt_38")}
                                    className={`${styles.dropdownAvatar} ${styles.avatarDynObjectFit}`}
                                    onError={(e) => {
                                        e.target.onerror = null;
                                        e.target.src = `${avatarDataUri(user?.name || readData("components.Workspace.TopNav", "fallback_8"))}`;
                                    }}
                                />
                                <div className={styles.profileInfo}>
                                    <span className={styles.profileName}>{user?.name || readData("components.Workspace.TopNav", "fallback_9")}</span>
                                    <span className={styles.profileEmail}>{user?.email || readData("components.Workspace.TopNav", "fallback_10")}</span>
                                    <span className={styles.profileRolePill}>
                                        {roleLabel}
                                    </span>
                                </div>
                            </div>

                            {/* Personal: profile, pay and documents */}
                            <div className={styles.menuLinks}>
                                {isModuleAllowed('settings', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => openFromMenu('settings')}>
                                        <Settings color="var(--signal)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_my_profile", "My profile")}</span>
                                    </button>
                                )}
                                {onOpenNav && isModuleAllowed('payroll', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => { onOpenNav('payslips'); setShowProfileMenu(false); }}>
                                        <Payslip color="var(--status-ok)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_my_payslips", "My payslips")}</span>
                                    </button>
                                )}
                                {isModuleAllowed('documents', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => openFromMenu('documents')}>
                                        <FolderOpen color="var(--pending)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_my_documents", "My documents")}</span>
                                    </button>
                                )}
                                {isModuleAllowed('team', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => openFromMenu('team')}>
                                        <TeamDirectory color="var(--hue-5)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_my_team_directory", "My team directory")}</span>
                                    </button>
                                )}
                            </div>

                            {/* Account and administration */}
                            <div className={styles.menuLinks}>
                                {isModuleAllowed('settings', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => openFromMenu('settings', 'platform', 'platform_notifications')}>
                                        <Tune color="var(--text-2)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_preferences", "Preferences")}</span>
                                    </button>
                                )}
                                {['SUPER_ADMIN', 'ADMIN'].includes(userRole) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem}
                                        onClick={() => {
                                            if (onTabChange) onTabChange('access_control');
                                            else openAccessControl();
                                            setShowProfileMenu(false);
                                        }}
                                    >
                                        <ShieldCheck color="var(--info)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_access_control", "Access control")}</span>
                                    </button>
                                )}
                                {tenantAccess?.platformAdmin && (
                                    <Link href="/platform" role="menuitem" className={styles.menuLinkItem} onClick={() => setShowProfileMenu(false)}>
                                        <PlatformConsole color="var(--signal)" className={styles.icon15} />
                                        <span>{t('navigation.platformConsole', 'Platform console')}</span>
                                    </Link>
                                )}
                                {String(userRole || user?.role || '').toUpperCase() === 'SUPER_ADMIN' && (
                                    <a href="/api-docs" target="_blank" rel="noopener noreferrer" role="menuitem" className={styles.menuLinkItem} onClick={() => setShowProfileMenu(false)}>
                                        <Api color="var(--signal)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_api_documentation", "API Documentation")}</span>
                                    </a>
                                )}
                                {isModuleAllowed('helpdesk', userRole, user?.id || user?.email) && (
                                    <button type="button" role="menuitem" className={styles.menuLinkItem} onClick={() => openFromMenu('helpdesk')}>
                                        <HelpOutline color="var(--text-2)" className={styles.icon15} />
                                        <span>{t("components.Workspace.TopNav.text_help_support", "Help & support")}</span>
                                    </button>
                                )}
                            </div>

                            {/* Logout Action */}
                            <div className={styles.logoutSection}>
                                <button type="button" role="menuitem" className={styles.logoutBtn} onClick={handleLogout}>
                                    <LogOut className={styles.icon15} />
                                    <span>{t("components.Workspace.TopNav.text_sign_out", "Sign out")}</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>

            </div>
            <MobileNav
                activeTab={activeTab}
                onTabChange={(tab, domain, sub) => onTabChange && onTabChange(tab, domain, sub)}
                onSelectConsole={onSelectConsole}
                quickActions={quickActions.map((action) => ({ id: action.id, label: action.label, icon: action.icon }))}
                settingsItems={settingsItems.map((item) => ({ id: item.id, tab: item.tab, domain: item.domain, label: item.label, icon: item.icon }))}
                onToggleMessages={onToggleMessages}
                onLogout={handleLogout}
                moreOpen={moreSheetOpen}
                onMoreOpenChange={setMoreSheetOpen}
            />
        </header>
    );
};

export default TopNav;

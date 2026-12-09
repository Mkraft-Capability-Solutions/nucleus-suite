"use client";
import LiveClock from '@/components/Dashboard/LiveClock';
import { cockpitCatalog } from '@/lib/cockpit-catalog';
import { resolveActiveConsole, resolvePermittedConsoles } from '@/lib/console-resolution';
import ScopeFilters, { DEFAULT_SCOPE } from '@/components/Dashboard/ScopeFilters';
import {useTranslation} from '@/context/I18nContext';
import { isPlatformOperator, PLATFORM_TABS } from '@/lib/platform-operator';

import NextImage from 'next/image';

import { loadWorkspaceResources, readData } from '../../services/workspace-data.mjs';
import { WORKSPACE_VIEW_RESOURCES } from '../../services/workspace-resources.mjs';

import React, { useState, useEffect, useRef } from 'react';
import {
    MoreHorizontal, Clock, Calendar, AlertCircle, DollarSign,
    Users, TrendingUp, Sun, Cloud, Mic, Sparkles, MapPin, Play, Bell,
    ChevronRight, FileText, Target, Plus, CreditCard,
    Filter, ChevronDown, ShieldCheck, Building2, RotateCcw, X, CalendarDays
} from 'lucide-react';
import shared from '../Dashboard/DashboardShared.module.css';
import styles from './MainWorkspace.module.css';
import CMSModal from './CMSModal';
import NucleusActionModal from './ActionFormModal';
import AccessControlModal from '../Dashboard/Modals/AccessControlModal';
import { useHRMS } from '@/context/HRMSContext';
import { useAuth } from '@/context/AuthContext';
import RoleProtected from '../auth/RoleProtected';
import { ROLES } from '@/utils/permissions';
import { getOperationalModule } from '@/lib/operational-module-registry';
import { isRenderableTab } from '@/lib/workspace-view-resolver';
import { getNavigationDomains } from '@/lib/workspace-navigation';
import { avatarDataUri } from "@/lib/avatar";
import dynamic from 'next/dynamic';

// Each workspace view is its own chunk, loaded when its tab opens, so a console page never ships the charts, tables and
// drag-and-drop code of the other modules.
const AttendanceView = dynamic(() => import('./AttendanceView'));
const LeaveView = dynamic(() => import('./LeaveView'));
const PerformanceView = dynamic(() => import('./PerformanceView'));
const PayrollView = dynamic(() => import('./PayrollView'));
const ProjectView = dynamic(() => import('./ProjectView'));
const TeamView = dynamic(() => import('./TeamView'));
const SettingsView = dynamic(() => import('./SettingsView'));
// These two read configuration the shell does not load: it is fetched before the view's code runs.
const PeopleCoreView = dynamic(() => loadWorkspaceResources(WORKSPACE_VIEW_RESOURCES.people).then(() => import('./PeopleCoreView')));
const RecruitmentView = dynamic(() => import('./RecruitmentView'));
const OnboardingView = dynamic(() => import('./OnboardingView'));
const AnalyticsView = dynamic(() => loadWorkspaceResources(WORKSPACE_VIEW_RESOURCES.analytics).then(() => import('./AnalyticsView')));
const ReportsView = dynamic(() => import('./reports/ReportsView'));
const LearningView = dynamic(() => import('./LearningView'));
const CompensationView = dynamic(() => import('./CompensationView'));
const ExperienceView = dynamic(() => import('./ExperienceView'));
const IntegrationsView = dynamic(() => import('./IntegrationsView'));
const ComplianceView = dynamic(() => import('./ComplianceView'));
const HelpdeskView = dynamic(() => import('./HelpdeskView'));
const ContractWorkforceView = dynamic(() => import('./ContractWorkforceView'));
const CatalogGridView = dynamic(() => import('./CatalogGridView'));
const OrgChartView = dynamic(() => import('./OrgChartView'));
const OperationalModuleView = dynamic(() => import('./OperationalModuleView'));
const AccessControlView = dynamic(() => import('./AccessControlView'));
const AdminOverview = dynamic(() => import('./AdminOverview'));
const OperationalCards = dynamic(() => import('@/components/Dashboard/OperationalCards'));
const NucleusInsightCard = dynamic(() => import('@/components/Dashboard/NucleusInsightCard'));
const GreetingHero = dynamic(() => import('@/components/Dashboard/GreetingHero'));
const PersonalDashboard = dynamic(() => import('../Dashboard/Personalization/PersonalDashboard'));
const PeopleCommandCentre = dynamic(() => import('../Dashboard/Views/PeopleCommandCentre'));
const HROpsConsole = dynamic(() => import('../Dashboard/Views/HROpsConsole'));
const AttendanceIntelligence = dynamic(() => import('../Dashboard/Views/AttendanceIntelligence'));
const TalentAcquisition = dynamic(() => import('../Dashboard/Views/TalentAcquisition'));
const PayrollControlRoom = dynamic(() => import('../Dashboard/Views/PayrollControlRoom'));
const PerformanceTalent = dynamic(() => import('../Dashboard/Views/PerformanceTalent'));
const ManagerCockpit = dynamic(() => import('../Dashboard/Views/ManagerCockpit'));
const EmployeeHome = dynamic(() => import('../Dashboard/Views/EmployeeHome'));
const MagnetixCapability = dynamic(() => import('../Dashboard/Views/MagnetixCapability'));
const NucleusIntelligence = dynamic(() => import('../Dashboard/Views/NucleusIntelligence'));
const DemoDataConsole = dynamic(() => import('../Platform/DemoData/DemoDataConsole'));
const MasterDataConsole = dynamic(() => import('../Platform/MasterData/MasterDataConsole'));
const WorkflowInbox = dynamic(() => import('../Workflow/Inbox/WorkflowInbox'));
const PlatformConsole = dynamic(() => import('../Platform/PlatformConsole'));
const AttendanceWorkspace = dynamic(() => import('@/modules/attendance/AttendanceWorkspace'));
const LeaveWorkspace = dynamic(() => import('@/modules/leave/LeaveWorkspace'));
const LifecycleWorkspace = dynamic(() => import('@/modules/lifecycle/LifecycleWorkspace'));
const DocumentsWorkspace = dynamic(() => import('@/modules/documents/DocumentsWorkspace'));
const DashboardWorkspace = dynamic(() => import('@/modules/dashboards/DashboardWorkspace'));
const NucleusAiPage = dynamic(() => import('./NucleusAiPage').then((module) => module.NucleusAiPage));

const ROLE_FALLBACKS = readData("components.Workspace.MainWorkspace", "ROLE_FALLBACKS_1");

const ROLE_PERMITTED_CONSOLES = readData("components.Workspace.MainWorkspace", "ROLE_PERMITTED_CONSOLES_2");

const MainWorkspace = ({
    activeTab,
    activeSubFeature,
    onTabChange,
    showCatalog = false,
    onToggleCatalog,
    activeDomain,
    onSelectDomain,
    searchQuery = '',
    activeConsole = readData("components.Workspace.MainWorkspace", "defaultValue_1"),
    onSelectConsole,
    onOpenNav
}) => {
  const { t } = useTranslation();
    const {t: translateText}=useTranslation();

    const {
        user, attendance = { status: 'absent' }, punchIn = () => {}, punchOut = () => {},
        leaves = [],
        announcements = [], announcementsLoaded = false, showToast = () => {}
    } = useHRMS() || {};
    const {
        user: authUser,
        getPermittedConsoles,
        isAccessControlOpen,
        closeAccessControl,
        openAccessControl,
        tenantAccess
    } = useAuth();
    const platformOperator = isPlatformOperator(user, tenantAccess);
    const currentRole = authUser?.role || ROLES.SUPER_ADMIN;
    // A workspace view opens from its own menu item.
    const attendanceRedesigned = activeSubFeature === 'attendance_workspace';
    const leaveRedesigned = activeSubFeature === 'leave_workspace';
    const lifecycleRedesigned = activeSubFeature === 'lifecycle_workspace';
    const activeProfile = ROLE_FALLBACKS[currentRole] || ROLE_FALLBACKS.SUPER_ADMIN;
    const rawName = authUser?.name || user?.name || activeProfile.name;
    const effectiveName = rawName || activeProfile.name;
    const firstName = effectiveName.split(' ')[0];
    const avatarUrl = authUser?.avatar || activeProfile.avatar;
    const [isCMSModalOpen, setIsCMSModalOpen] = useState(false);
    const [actionRequest, setActionRequest] = useState(null);
    const operationalModule = getOperationalModule(activeTab);
    const handleSetConsole = onSelectConsole;

    // Latest punch handlers, read by the voice listener below without re-subscribing on every render.
    const punchHandlersRef = useRef({ punchIn, punchOut });
    useEffect(() => {
        punchHandlersRef.current = { punchIn, punchOut };
    });

    useEffect(() => {
        const openAction = (event) => setActionRequest(event.detail);
        const handleVoicePunch = (e) => {
            if (e.detail?.type === 'OUT') {
                punchHandlersRef.current.punchOut();
            } else {
                punchHandlersRef.current.punchIn();
            }
        };
        window.addEventListener('nucleus:open-action', openAction);
        // Voice/assistant punches are handled by AttendanceFAB (the single punch control).
        return () => {
            window.removeEventListener('nucleus:open-action', openAction);
        };
    }, []);

    const activeSubmissions = useRef(new Set());
    const completeAction = async ({ action, title, values, context }) => {
        const dedupeKey = `${action}:${JSON.stringify(values || {})}`;
        if (activeSubmissions.current.has(dedupeKey)) {
            return { success: true };
        }
        activeSubmissions.current.add(dedupeKey);
        setTimeout(() => activeSubmissions.current.delete(dedupeKey), 2500);

        
        // Map dynamic action form to dedicated live backend API routes
        const endpointMap = {
            employee: '/api/v1/people',
            legal_entity: '/api/v1/organization/legal-entities',
            location: '/api/v1/organization/locations',
            position: '/api/v1/requisitions',
            document: '/api/v1/documents',
            invite: '/api/v1/invitations',
            oneOnOne: '/api/v1/checkins',
            feedback360: '/api/v1/feedback',
            okr: '/api/v1/objectives',
            wellbeing: '/api/v1/checkins',
            compCycle: '/api/v1/compensation/cycles',
            offCycleOt: '/api/v1/ot-requests',
            arrears: '/api/v1/commands/retro-arrears',
            contractor: '/api/v1/contractors/agencies',
            debitNote: '/api/v1/payroll-accounting',
            filing: '/api/v1/operations/filings',
            inspector: '/api/v1/compliance',
            apiKey: '/api/v1/webhooks/endpoints',
            connector: '/api/v1/webhooks/subscriptions',
            learningPath: '/api/v1/my-learning',
            focusBlock: '/api/v1/checkins',
            photo: '/api/v1/operations/photos',
            biometric: '/api/v1/attendance',
            returnPlan: '/api/v1/leave/early-returns',
            kudos: '/api/v1/recognition-events',
            probation: '/api/v1/checkins',
            ticket: '/api/v1/helpdesk/tickets',
            reply: '/api/v1/helpdesk/tickets',
            settings: '/api/v1/tenant/settings',
            assetReturn: '/api/v1/assets',
            clearance: '/api/v1/settlement-proposals',
            roster: '/api/v1/ops/modules/roster_schedule/records',
            leaveDecision: '/api/v1/leave-requests/decide',
            benefitLock: '/api/v1/benefits/plans',
            payrollPreview: '/api/v1/payroll-runs',
            actionReversal: '/api/v1/ai/actions',
            anomalyReview: '/api/v1/payroll-anomalies',
            offer: '/api/v1/ops/modules/offer_management/records',
            create_offer: '/api/v1/ops/modules/offer_management/records',
            offer_management: '/api/v1/ops/modules/offer_management/records',
            gate_pass: '/api/v1/gate-passes',
            gatePass: '/api/v1/gate-passes',
            leave: '/api/v1/leave-requests',
            leave_request: '/api/v1/leave-requests'
        };

        const targetEndpoint = endpointMap[action] || `/api/v1/operations/${action}`;
        let res;
        let json = null;
        try {
            res = await fetch(targetEndpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
                // Master-data routes validate strictly: send only the form values.
                body: JSON.stringify(targetEndpoint.startsWith('/api/v1/organization/') ? values : { action, ...values, context })
            });
            json = await res.json().catch(() => null);
        } catch {
            res = null;
        }
        if (!res || !res.ok) {
            // The server is the source of truth: never report success for a save it did not accept.
            const detail = json?.error?.message || json?.detail || json?.message
                || translateText("components.Workspace.MainWorkspace.text_save_failed", "This could not be saved. Check the details and try again.");
            showToast(title, detail, 'error');
            return { success: false, error: detail, invalidParams: json?.error?.details || json?.invalid_params };
        }

        const record = { action, title, values, context, result: json?.data ?? null, recordedAt: new Date().toISOString() };
        window.dispatchEvent(new CustomEvent('nucleus:action-completed', { detail: record }));
        if (action === 'photo' && json?.data?.photoUrl) {
            window.dispatchEvent(new CustomEvent('nucleus:profile-updated', { detail: { photoUrl: json.data.photoUrl } }));
        } else if (action === 'settings') {
            const profileRes = await fetch('/api/v1/operations/profile', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(values)
            }).catch(() => null);
            const profile = profileRes?.ok ? await profileRes.json().catch(() => null) : null;
            if (profile?.data) window.dispatchEvent(new CustomEvent('nucleus:profile-updated', { detail: profile.data }));
        }

        showToast(title, translateText("components.Workspace.MainWorkspace.text_saved", "Saved."), 'success');
        return { success: true, data: json?.data ?? null };
    };

    // Organisation scope chosen in the dashboard filter row (super admin). Announced so cockpit views can scope their queries.
    const [dashboardScope, setDashboardScopeState] = useState(DEFAULT_SCOPE);
    const setDashboardScope = (scope) => {
        setDashboardScopeState(scope);
        window.dispatchEvent(new CustomEvent('nucleus:dashboard-scope', { detail: scope }));
    };

    const roleConsoleIds = getPermittedConsoles ? getPermittedConsoles(currentRole) : (ROLE_PERMITTED_CONSOLES[currentRole] || readData("components.Workspace.MainWorkspace", "permittedConsoleIds_3"));
    // Cockpit consoles (S1…S10) only where the server would serve this member (tenant/entitlements `cockpits`), so a
    // role's default never opens a cockpit that answers 403; when none of the role's cockpits is allowed, the member's own.
    const serverCockpits = Array.isArray(tenantAccess?.cockpits) ? tenantAccess.cockpits : null;
    // The server's cockpit list is authoritative; the persona list only orders it (src/lib/console-resolution.ts).
    // Dashboards (/api/v1/dashboards/sN, tenant/entitlements `boards`) the persona lists and the server would serve: a
    // member whose cockpit endpoints refuse them (no role grant yet) still lands on their own board (S8/S7) with charts.
    const serverBoards = Array.isArray(tenantAccess?.boards) ? tenantAccess.boards.map(String) : [];
    const personaBoards = serverBoards.filter((code) => roleConsoleIds.map((id) => String(id).toUpperCase()).includes(code));
    const servedConsoles = serverCockpits ? [...new Set([...serverCockpits, ...personaBoards])] : null;
    const permittedConsoleIds = resolvePermittedConsoles(roleConsoleIds.map(String), servedConsoles);

    const getRoleDefaultScreen = (role) => {
        switch (role) {
            case ROLES.FINANCE_MANAGER: return 'S5';
            case ROLES.HR_MANAGER: return 'S2';
            case ROLES.PROJECT_MANAGER:
            case ROLES.TEAM_LEAD: return 'S7';
            case ROLES.EMPLOYEE: return 'S8';
            case ROLES.SUPER_ADMIN:
            default: return 'S1';
        }
    };

    const safeActiveConsole = resolveActiveConsole(activeConsole, permittedConsoleIds, tenantAccess?.defaultConsole ?? null, readData("components.Workspace.MainWorkspace", "fallback_2"));
    const activeDashboardScreen = safeActiveConsole || getRoleDefaultScreen(currentRole);

    // A console served only as a dashboard board (its classic cockpit endpoint would refuse this member) renders the
    // board view, never a cockpit that answers 403.
    const boardOnlyConsole = Boolean(serverCockpits) && !serverCockpits.includes(activeDashboardScreen) && personaBoards.includes(activeDashboardScreen);
    const useBoardView = boardOnlyConsole;

    // --- UNIFIED COCKPIT & ROLE-BASED DASHBOARD RENDERER ---
    // Every role lands on its role console (charts, live figures); the personal widget layout stays one click away
    // ("Return to my dashboard" in classic, "My widgets" in the board view).
    const [personalDashboard, setPersonalDashboard] = useState(false);
    const supportsPersonalDashboard = (currentRole === ROLES.SUPER_ADMIN && activeDashboardScreen === 'S10') || (currentRole === ROLES.HR_MANAGER && activeDashboardScreen === 'S2') || (currentRole === ROLES.EMPLOYEE && activeDashboardScreen === 'S8');
    const renderDashboard = () => {
        if (supportsPersonalDashboard && personalDashboard) return <PersonalDashboard key={`${authUser.email}:${activeDashboardScreen}`} consoleId={activeDashboardScreen} onNavigate={onTabChange} onShowConsole={() => setPersonalDashboard(false)} />;
        if (activeDashboardScreen === 'S10' && [ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(currentRole)) return <AdminOverview user={authUser} onNavigate={onTabChange} />;
        const isEmployee = activeDashboardScreen === 'S8';
        const isExecutive = activeDashboardScreen === 'S1' || (currentRole === ROLES.SUPER_ADMIN && !isEmployee);
        const isManager = activeDashboardScreen === 'S7';

        return (
            <div className={styles.dynDisplayFlexDirection}>

                {/* 1. OPERATIONAL HERO & QUICK ACTIONS LAUNCHPAD + NUCLEUS AI INSIGHT */}
                <div className={styles.pulseHeroRow}>
                <GreetingHero
                    persona={isEmployee ? 'employee' : isManager ? 'manager' : isExecutive ? 'executive' : 'operations'}
                    firstName={firstName}
                    roleLabel={authUser?.roleLabel || ''}
                    consoleLabel={cockpitCatalog.find((cockpit) => cockpit.code === activeDashboardScreen)?.label ?? ''}
                    broadcastCount={announcementsLoaded ? announcements.length : null}
                    punchedIn={attendance.status === 'present'}
                    onNavigate={(tab) => onTabChange(tab)}
                    onOpenBroadcasts={() => setIsCMSModalOpen(true)}
                />
                <NucleusInsightCard />
                </div>

                {/* 2. ORGANISATION SCOPE FILTERS (super admin only; options from the tenant's master data) */}
                {currentRole === 'SUPER_ADMIN' && <ScopeFilters value={dashboardScope} onChange={setDashboardScope} />}

                {/* 3. ROLE-BASED ANALYTICAL CHARTS SUITE — only once the server's cockpit list is known, so a role default
                    never requests a cockpit the member may not open while access is still loading. */}
                {serverCockpits && <>
                {activeDashboardScreen === 'S1' && <PeopleCommandCentre onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S2' && <HROpsConsole onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S3' && <AttendanceIntelligence onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S4' && <TalentAcquisition onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S5' && <PayrollControlRoom onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S6' && <PerformanceTalent onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S7' && <ManagerCockpit onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S8' && <EmployeeHome onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S9' && <MagnetixCapability onNavigate={onTabChange} />}
            {activeDashboardScreen === 'S10' && <NucleusIntelligence onNavigate={onTabChange} />}
                </>}

            {/* 3. GROUNDED OPERATIONAL CARDS: attention items, broadcasts and projects from the API */}
            <OperationalCards announcements={announcements} onOpenBroadcasts={() => setIsCMSModalOpen(true)} onNavigate={onTabChange} />
        </div>
    );
};

    // --- OTHER TABS (Placeholders) ---
    const renderTeam = () => (
        <div className={styles.dynPadding}><h2>{readData("components.Workspace.MainWorkspace", "renderTeam_text_115")}</h2></div>
    );
    const renderLeaves = () => (
        <div className={styles.dynPadding}><h2>{readData("components.Workspace.MainWorkspace", "renderLeaves_text_116")}</h2></div>
    );
    const renderPayroll = () => (
        <div className={styles.dynPadding}><h2>{readData("components.Workspace.MainWorkspace", "renderPayroll_text_117")}</h2></div>
    );
    const renderPerformance = () => (
        <div className={styles.dynPadding}><h2>{readData("components.Workspace.MainWorkspace", "renderPerformance_text_118")}</h2></div>
    );

    return (
        <div className={styles.workspace}>
            {showCatalog ? (
                <CatalogGridView
                    onSelectFeature={(targetTab, domain, itemId) => {
                        onTabChange(targetTab, domain, itemId);
                    }}
                    searchQuery={searchQuery}
                />
            ) : (
                <>
                    {/* The page breadcrumb (Breadcrumb.tsx, above) is the single trail: module › group › page, with the module crumb navigating back. */}

                    {/* Display Content based on Active Tab */}
                    {activeTab === 'dashboard' && useBoardView && (
                        <DashboardWorkspace
                            activeConsole={activeDashboardScreen}
                            permittedConsoles={permittedConsoleIds}
                            onSelectConsole={handleSetConsole}
                            onNavigate={onTabChange}
                            onOpenNav={onOpenNav}
                            userName={effectiveName}
                            announcements={announcements}
                            onOpenAnnouncements={() => setIsCMSModalOpen(true)}
                            personal={supportsPersonalDashboard ? <PersonalDashboard key={`${authUser?.email}:${activeDashboardScreen}`} consoleId={activeDashboardScreen} onNavigate={onTabChange} onShowConsole={() => {}} /> : null}
                        />
                    )}
                    {activeTab === 'dashboard' && !useBoardView && <>{supportsPersonalDashboard && !personalDashboard && <button className={styles.dynMarginPadding} onClick={() => setPersonalDashboard(true)}>{translateText("modules.dashboards.DashboardWorkspace","viewWidgets")}</button>}{renderDashboard()}</>}

            {/* Documents: the library by company, department and person (access decided by the API) */}
            {activeTab === 'documents' && <DocumentsWorkspace organisation={tenantAccess?.tenant?.name} />}

            {/* Module 1: People Core */}
            {activeTab === 'people_core' && (
                <RoleProtected moduleKey="people_core" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE]}>
                    <PeopleCoreView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 2: Global Payroll & EWA */}
            {activeTab === 'payroll' && (
                <RoleProtected moduleKey="payroll" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.FINANCE_MANAGER, ROLES.HR_MANAGER, ROLES.EMPLOYEE, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD]}>
                    <PayrollView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 3: Talent Acquisition / ATS */}
            {(activeTab === 'recruitment' || activeTab === 'talent') && (
                <RoleProtected moduleKey="recruitment" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE]}>
                    <RecruitmentView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 4: Onboarding & Lifecycle */}
            {activeTab === 'onboarding' && (
                <RoleProtected moduleKey="onboarding" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE]}>
                    {lifecycleRedesigned
                        ? <LifecycleWorkspace activeSubFeature={activeSubFeature} onOpenNav={onOpenNav} />
                        : <OnboardingView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />}
                </RoleProtected>
            )}

            {/* Module 5: Performance & OKRs */}
            {activeTab === 'performance' && (
                <RoleProtected moduleKey="performance" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE]}>
                    <PerformanceView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 6: Attendance & Leaves */}
            {activeTab === 'attendance' && (
                <RoleProtected moduleKey="attendance" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    {attendanceRedesigned
                        ? <AttendanceWorkspace activeSubFeature={activeSubFeature} onOpenDashboard={() => onTabChange('dashboard')} />
                        : <AttendanceView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />}
                </RoleProtected>
            )}
            {activeTab === 'leaves' && (
                <RoleProtected moduleKey="leaves" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    {leaveRedesigned
                        ? <LeaveWorkspace activeSubFeature={activeSubFeature} />
                        : <LeaveView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />}
                </RoleProtected>
            )}

            {/* Module 7: People Intelligence / Analytics */}
                {activeTab === 'analytics' && (
                    <RoleProtected moduleKey="analytics" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER, ROLES.PROJECT_MANAGER]}>
                        <AnalyticsView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                    </RoleProtected>
                )}

                {activeTab === 'reports' && (
                    <ReportsView activeSubFeature={activeSubFeature} onOpenNav={onOpenNav} />
                )}

                {activeTab === 'operational_reports' && (
                    <RoleProtected moduleKey="analytics" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER, ROLES.PROJECT_MANAGER]}>
                        <AnalyticsView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature="operational_reports" />
                    </RoleProtected>
                )}

            {/* Module 8: Learning & Development (L&D) */}
            {activeTab === 'learning' && (
                <RoleProtected moduleKey="learning" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    <LearningView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 9: Compensation & Benefits */}
            {activeTab === 'compensation' && (
                <RoleProtected moduleKey="compensation" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    <CompensationView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 10: Experience, MCI & Vedic Wellbeing */}
            {activeTab === 'experience' && (
                <RoleProtected moduleKey="experience" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    <ExperienceView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 11: Integrations & API Platform */}
            {activeTab === 'integrations' && (
                <RoleProtected moduleKey="integrations" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER]}>
                    <IntegrationsView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 6: Statutory Compliance Engine & Labour Codes Simulator */}
            {activeTab === 'compliance' && (
                <RoleProtected moduleKey="compliance" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER]}>
                    <ComplianceView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 7: Helpdesk & Grounded Policy Assistant */}
            {activeTab === 'helpdesk' && (
                <RoleProtected moduleKey="helpdesk" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE]}>
                    <HelpdeskView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Module 13: Contract & Contingent Workforce */}
            {activeTab === 'contract_workforce' && (
                <RoleProtected moduleKey="contract_workforce" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD]}>
                    <ContractWorkforceView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Workspaces, Teams & Settings */}
            {activeTab === 'org_chart' && (
                <RoleProtected moduleKey="org_chart" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE, ROLES.TRAINEE]}>
                    <OrgChartView activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {activeTab === 'projects' && (
                <RoleProtected moduleKey="projects" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE, ROLES.TRAINEE]}>
                    <ProjectView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {activeTab === 'team' && (
                <RoleProtected moduleKey="team" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE, ROLES.TRAINEE]}>
                    <TeamView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {activeTab === 'settings' && (
                <RoleProtected moduleKey="settings" allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.FINANCE_MANAGER, ROLES.EMPLOYEE, ROLES.TRAINEE]}>
                    <SettingsView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Platform Security & Access Control Governance Studio (Dedicated Page) */}
            {activeTab === 'access_control' && (
                <RoleProtected allowedRoles={[ROLES.SUPER_ADMIN, ROLES.ADMIN]}>
                    <AccessControlView onNavigate={onTabChange} onSelectConsole={onSelectConsole} activeSubFeature={activeSubFeature} />
                </RoleProtected>
            )}

            {/* Platform demo-data generator: platform administrators only (the API enforces it again) */}
            {PLATFORM_TABS.includes(activeTab) && !platformOperator && (
                <section className={styles.notBuilt} role="alert">
                    <h1 className={styles.notBuiltTitle}>{t('navigation.accessRestricted', 'Access restricted')}</h1>
                    <p>{t('navigation.platformOnly', 'This area is for platform operators.')}</p>
                </section>
            )}
            {activeTab === 'workflow_inbox' && <WorkflowInbox />}
            {activeTab === 'demo_data' && platformOperator && <DemoDataConsole />}
            {activeTab === 'platform_master_data' && platformOperator && <MasterDataConsole />}
            {(activeTab === 'platform_companies' || activeTab === 'platform_company_users') && platformOperator && (
                <PlatformConsole key={activeTab} embedded adminName={user?.name ?? null} initialTab={activeTab === 'platform_company_users' ? 'users' : 'modules'} />
            )}

            {/* Nucleus AI Live Spoken Assistant Cockpit */}
            {(activeTab === 'nucleus_ai' || activeTab === 'nucleus-ai') && (
                <NucleusAiPage />
            )}

                {operationalModule && activeTab !== 'operational_reports' && (
                <RoleProtected moduleKey={operationalModule.primary} allowedRoles={[ROLES.SUPER_ADMIN, ROLES.HR_MANAGER, ROLES.FINANCE_MANAGER, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD, ROLES.EMPLOYEE]}>
                    <OperationalModuleView key={operationalModule.id} module={operationalModule} onNavigate={onTabChange} />
                </RoleProtected>
            )}

            {/* Honest state for a menu item with no screen yet: never fall back to an unrelated page */}
            {activeTab && !isRenderableTab(activeTab, (id) => Boolean(getOperationalModule(id))) && (
                <section className={styles.notBuilt} role="status">
                    <h1 className={styles.notBuiltTitle}>{t('navigation.screenBeingBuilt', 'This screen is being built')}</h1>
                    <p className={styles.notBuiltBody}>{t('navigation.screenBeingBuiltBody', { label: translateText(getNavigationDomains().flatMap((domain) => domain.groups.flatMap((group) => group.items)).find((item) => item.id === activeSubFeature)?.label ?? activeTab) })}</p>
                </section>
            )}

            {/* Enterprise Content & Policy CMS Modal */}
            <CMSModal
                isOpen={isCMSModalOpen}
                onClose={() => setIsCMSModalOpen(false)}
                showToast={showToast}
            />

            {/* Enterprise Access Control & Permissions Governance Modal */}
            <AccessControlModal
                isOpen={isAccessControlOpen}
                onClose={closeAccessControl}
            />
            <NucleusActionModal
                request={actionRequest}
                onClose={() => setActionRequest(null)}
                onComplete={completeAction}
            />
                </>
            )}
        </div>
    );
};

export default MainWorkspace;

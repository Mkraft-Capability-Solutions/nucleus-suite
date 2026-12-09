'use client';

import { createContext, useContext, useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession, signOut as betterAuthSignOut } from '@/lib/auth-client';

/** Backoff between session re-checks after a failed check (ms). Kept short: the user is waiting on a loader. */
const SESSION_RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];
import { PASSWORD_LOGIN_PATH, storeSignedInUser } from '@/lib/auth/password-login';
import { mutate as mutateSwr } from 'swr';
import { clearFetchCache, installFetchCoalescing, onApiRefreshed, prefetchApi, setFetchCacheScope, setTenantlessGuard } from '@/lib/http/coalesce-fetch';
import { prefetchAfterSignIn } from '@/lib/http/prefetch';
import { cockpitCatalog } from '@/lib/cockpit-catalog';
import { isTenantlessPlatformOperator, PLATFORM_OPERATOR_PERSONA } from '@/lib/platform-operator';
import { entitlementForNavItem, entitlementForTab, snapshotAllows } from '@/lib/entitlements/routes';

const TENANT_ACCESS_PATH = '/api/v1/tenant/entitlements';

// Page-load performance: identical concurrent API reads share one request, and the opened dashboard's
// data starts loading immediately at boot (in parallel with the session check) instead of after the shell.
if (typeof window !== 'undefined') {
    installFetchCoalescing();
    try {
        const signedIn = document.cookie.includes('nucleus_session');
        // Instant revisit: the profile saved at sign-in names this browser's user and tenant, so the persisted read
        // cache for exactly that scope can answer the first screen while the session check runs. The auth provider
        // confirms or replaces the scope (a different user or tenant drops it).
        const saved = signedIn ? JSON.parse(window.localStorage.getItem('nucleus_user') || 'null') : null;
        if (saved?.id && saved?.tenantId) setFetchCacheScope(`${saved.tenantId}:${saved.id}`);
        const nav = JSON.parse(window.sessionStorage.getItem('nucleus_nav_state') || 'null');
        const code = nav?.activeTab === 'dashboard' ? String(nav.activeConsole || nav.activeSubFeature || '').toUpperCase() : '';
        const cockpit = code ? cockpitCatalog.find((c) => c.code === code) : null;
        if (signedIn && cockpit) prefetchApi(cockpit.endpoint);
        if (signedIn) prefetchApi(TENANT_ACCESS_PATH);
        if (signedIn) prefetchAfterSignIn();
    } catch {
        // No saved navigation: the screen loads its data when it mounts.
    }
}
/** localStorage keys that hold organisation records; cleared when the user or organisation changes. */
const TENANT_CACHE_KEYS = ['nucleus_custom_employees'];
const DATA_SCOPE_KEY = 'nucleus_data_scope';

const AuthContext = createContext({
    user: null,
    isLoading: true,
    isSigningOut: false,
    login: async () => { },
    logout: () => { },
    hasPermission: (permission) => false,
    permissionState: (permission) => null,
    isModuleAllowed: (...args) => true,
    isConsoleAllowed: (...args) => true,
    tenantAccess: null,
    isEntitled: () => true,
    isNavItemEnabled: () => true,
    isTabEnabled: () => true,
    entitlementConfig: () => ({}),
    refreshTenantAccess: async () => {},
    switchTenant: async () => false,
});

export const DEFAULT_MODULE_PERMISSIONS = {
    people_core: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    payroll: ['SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'HR_MANAGER', 'EMPLOYEE', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    recruitment: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    onboarding: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    performance: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    attendance: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    leaves: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    analytics: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'PROJECT_MANAGER'],
    learning: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    compensation: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'EMPLOYEE'],
    experience: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    integrations: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'],
    compliance: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER'],
    helpdesk: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    contract_workforce: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    projects: ['SUPER_ADMIN', 'ADMIN', 'PROJECT_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    team: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE'],
    settings: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'FINANCE_MANAGER', 'EMPLOYEE']
};

export const DEFAULT_CONSOLE_PERMISSIONS = {
    S1: ['SUPER_ADMIN', 'ADMIN'],
    S2: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'],
    S3: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    S4: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'],
    S5: ['SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER'],
    S6: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    S7: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'],
    S8: ['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'HR_MANAGER', 'FINANCE_MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    S9: ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'TEAM_LEAD', 'EMPLOYEE'],
    S10: ['SUPER_ADMIN', 'ADMIN']
};

export const AuthProvider = ({ children }) => {
    const router = useRouter();
    const [isSigningOut, setIsSigningOut] = useState(false);
    const [isAccessControlOpen, setIsAccessControlOpen] = useState(false);
    const [modulePermissions, setModulePermissions] = useState(DEFAULT_MODULE_PERMISSIONS);
    const [consolePermissions, setConsolePermissions] = useState(DEFAULT_CONSOLE_PERMISSIONS);
    const { data: liveSession, isPending: isSessionPending, error: sessionError, refetch: refetchSession } = useSession();
    // A failed session check (network error, 5xx, timeout under load) is not a sign-out: keep the last
    // confirmed session and check again. A definite "no session" answer (no error) still signs the person out.
    const [confirmedSession, setConfirmedSession] = useState(null);
    // Compare by session id: useSession() may hand back a new object on every render.
    const liveKey = liveSession?.session?.id ?? liveSession?.user?.id ?? null;
    const confirmedKey = confirmedSession?.session?.id ?? confirmedSession?.user?.id ?? null;
    if (liveSession && liveKey !== confirmedKey) setConfirmedSession(liveSession);
    if (!liveSession && !sessionError && !isSessionPending && confirmedSession) setConfirmedSession(null);
    const session = liveSession ?? (sessionError ? confirmedSession : null);
    // A failed check (429 rate limit, 5xx, network) is retried with backoff. Until the retries run out the
    // session is reported as still loading, so a page reload during a hiccup never bounces to the login page.
    const [sessionRetries, setSessionRetries] = useState(0);
    const retryingSession = Boolean(sessionError) && !confirmedSession && sessionRetries < SESSION_RETRY_DELAYS_MS.length;
    const isLoading = isSessionPending || retryingSession;
    if (!sessionError && sessionRetries !== 0) setSessionRetries(0);
    useEffect(() => {
        if (!sessionError || typeof refetchSession !== 'function') return;
        if (sessionRetries >= SESSION_RETRY_DELAYS_MS.length) return;
        const timer = setTimeout(() => {
            setSessionRetries((count) => count + 1);
            void refetchSession();
        }, SESSION_RETRY_DELAYS_MS[sessionRetries]);
        return () => clearTimeout(timer);
    }, [sessionError, sessionRetries, refetchSession]);
    const [liveProfile, setLiveProfile] = useState(null);
    // The active organisation's plan and the member's persona, from the server (never from client state).
    const [tenantAccess, setTenantAccess] = useState(null);
    // The identity whose access lookup has answered (with access or a definite refusal). Until it matches the
    // signed-in identity the workspace shows its loader, never a default persona with placeholder cards.
    const [accessResolvedFor, setAccessResolvedFor] = useState(null);
    
    const [savedUser, setSavedUser] = useState(() => {
        if (typeof window === 'undefined') return null;
        try {
            const hasCookie = document.cookie.includes('nucleus_session');
            if (!hasCookie) return null;
            const item = localStorage.getItem('nucleus_user');
            return item ? JSON.parse(item) : null;
        } catch {
            return null;
        }
    });

    const activeIdentity = isSigningOut ? null : (session?.user || (typeof document !== 'undefined' && document.cookie.includes('nucleus_session') ? savedUser : null));

    const tenantlessIdentity = isTenantlessPlatformOperator(activeIdentity, tenantAccess);
    // Set during render so child effects (which run before this provider's effects) already see the guard.
    setTenantlessGuard(Boolean(activeIdentity) && tenantlessIdentity);
    // Demo "view as" (migration 0078): the member being viewed replaces the demo login's identity on screen.
    const viewingAs = tenantAccess?.viewingAs ?? null;
    const identityEmail = viewingAs?.email ?? activeIdentity?.email;
    useEffect(() => {
        if (!identityEmail) return;
        // A platform operator with no company has no tenant profile to load.
        if (tenantlessIdentity) return;
        let active = true;
        fetch('/api/v1/operations/profile', { cache: 'no-store' })
            .then(res => res.ok ? res.json() : null)
            .then(json => {
                if (active && json?.data?.name) {
                    if (!json.data.email || json.data.email.toLowerCase() === identityEmail.toLowerCase()) {
                        setLiveProfile(json.data);
                    }
                }
            })
            .catch(() => {});

        const handleProfileUpdated = (e) => {
            if (e.detail?.name || e.detail?.photoUrl) {
                setLiveProfile(prev => ({
                    ...(prev || {}),
                    ...e.detail,
                    name: e.detail.name || prev?.name,
                    avatar: e.detail.photoUrl || prev?.avatar,
                    image: e.detail.photoUrl || prev?.image
                }));
            }
        };
        window.addEventListener('nucleus:profile-updated', handleProfileUpdated);
        return () => {
            active = false;
            window.removeEventListener('nucleus:profile-updated', handleProfileUpdated);
        };
    }, [identityEmail, tenantlessIdentity]);

    const user = activeIdentity ? {
        id: activeIdentity.id,
        name: (liveProfile?.email?.toLowerCase() === activeIdentity.email?.toLowerCase() && liveProfile?.name) ? liveProfile.name : (activeIdentity.name || 'User'),
        email: activeIdentity.email,
        role: (activeIdentity.role || 'EMPLOYEE').toUpperCase(),
        ...(savedUser || {}),
        ...(activeIdentity || {}),
        ...(liveProfile && (!liveProfile.email || liveProfile.email.toLowerCase() === identityEmail?.toLowerCase()) ? {
            avatar: liveProfile.photoUrl || liveProfile.avatar || activeIdentity.avatar,
            image: liveProfile.photoUrl || liveProfile.image || activeIdentity.image,
            phone: liveProfile.phone || activeIdentity.phone,
            designation: liveProfile.jobTitle || activeIdentity.designation,
            dept: liveProfile.dept || activeIdentity.dept,
            location: liveProfile.location || activeIdentity.location,
            name: liveProfile.name || activeIdentity.name
        } : {})
    } : null;

    const userWithTenant = user && tenantAccess && activeIdentity ? {
        ...user,
        ...(viewingAs ? {
            id: viewingAs.id,
            email: viewingAs.email,
            name: (liveProfile?.email?.toLowerCase() === viewingAs.email.toLowerCase() && liveProfile?.name) ? liveProfile.name : viewingAs.name,
            viewedAs: true,
        } : {}),
        role: tenantAccess.persona,
        roleLabel: tenantAccess.roleLabel ?? user.roleLabel ?? null,
        roles: tenantAccess.roles ?? user.roles ?? [],
        defaultConsole: tenantAccess.defaultConsole,
        tenantId: tenantAccess.tenant?.id ?? user.tenantId,
        tenantName: tenantAccess.tenant?.name ?? user.tenantName,
        tenantSlug: tenantAccess.tenant?.slug ?? user.tenantSlug,
        platformAdmin: tenantAccess.platformAdmin,
    } : user;

    // Revisit cache scope: tenant + signed-in user. Sign-out or a tenant switch changes it and drops every cached read.
    const fetchCacheScope = userWithTenant?.id && userWithTenant?.tenantId ? `${userWithTenant.tenantId}:${userWithTenant.id}` : null;
    // Only a known scope is applied; while the session resolves (null) the boot scope stays. Sign-out clears it.
    useEffect(() => { if (fetchCacheScope) setFetchCacheScope(fetchCacheScope); }, [fetchCacheScope]);
    // SWR screens: a background refresh that returned new data revalidates the matching SWR key (other read hooks
    // subscribe themselves through useApiRefresh).
    useEffect(() => onApiRefreshed((path) => { void mutateSwr((key) => typeof key === 'string' && key === path); }), []);

    const loadTenantAccess = async () => {
        try {
            const res = await fetch(TENANT_ACCESS_PATH, { cache: 'no-store', credentials: 'same-origin' });
            if (!res.ok) {
                setTenantAccess(null);
                return null;
            }
            const json = await res.json();
            setTenantAccess(json?.data ?? null);
            return json?.data ?? null;
        } catch {
            return null;
        }
    };

    useEffect(() => {
        if (!activeIdentity?.id) return;
        let active = true;
        // The persona, consoles and modules come from this call; a transient failure must not leave the
        // person in the default employee view, so server errors and network failures are retried.
        // Called with an Event when entitlements change: that read must not reuse a shared boot response.
        const refresh = async (event) => {
            const path = event ? `${TENANT_ACCESS_PATH}?fresh=${Date.now()}` : TENANT_ACCESS_PATH;
            for (let attempt = 0; attempt < 3 && active; attempt++) {
                try {
                    const res = await fetch(path, { cache: 'no-store', credentials: 'same-origin' });
                    if (res.ok) {
                        const json = await res.json();
                        if (active) { setTenantAccess(json?.data ?? null); setAccessResolvedFor(activeIdentity.id); }
                        // Keep the saved profile's landing console in step with the server, so the next page load's
                        // boot prefetch asks only for a cockpit this member may open.
                        try {
                            const stored = JSON.parse(localStorage.getItem('nucleus_user') || 'null');
                            const next = json?.data?.defaultConsole;
                            if (stored && next && stored.id === activeIdentity.id && stored.defaultConsole !== next) {
                                localStorage.setItem('nucleus_user', JSON.stringify({ ...stored, defaultConsole: next }));
                            }
                        } catch {
                            // Storage unavailable (private window): the boot prefetch is only a speed-up.
                        }
                        return;
                    }
                    if (res.status < 500) { if (active) { setTenantAccess(null); setAccessResolvedFor(activeIdentity.id); } return; }
                } catch {
                    // network error: retry below
                }
                await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
            }
            // Retries exhausted: stop waiting and let the workspace render its own error/empty states.
            if (active) setAccessResolvedFor(activeIdentity.id);
        };
        refresh();
        window.addEventListener('nucleus:entitlements-changed', refresh);
        return () => {
            active = false;
            window.removeEventListener('nucleus:entitlements-changed', refresh);
        };
    }, [activeIdentity?.id]);

    // Browser-cached organisation data (employees created in the workspace) belongs to one user in one
    // organisation. When a different user or organisation becomes active in this browser, drop it and
    // reload so no screen starts from another organisation's records.
    const dataScope = activeIdentity?.id && tenantAccess?.tenant?.id ? `${activeIdentity.id}:${tenantAccess.tenant.id}` : null;
    useEffect(() => {
        if (!dataScope || typeof window === 'undefined') return;
        try {
            const previous = localStorage.getItem(DATA_SCOPE_KEY);
            if (previous === dataScope) return;
            localStorage.setItem(DATA_SCOPE_KEY, dataScope);
            const hadCachedRecords = TENANT_CACHE_KEYS.some((key) => localStorage.getItem(key) !== null);
            TENANT_CACHE_KEYS.forEach((key) => localStorage.removeItem(key));
            if (hadCachedRecords) window.location.reload();
        } catch { /* storage unavailable: nothing cached */ }
    }, [dataScope]);

    const snapshot = activeIdentity ? (tenantAccess?.snapshot ?? null) : null;
    /** True when the module / sub-module / feature key is active for the organisation (unknown until loaded: true). */
    const isEntitled = (key) => snapshotAllows(snapshot, key);
    const isNavItemEnabled = (navId) => snapshotAllows(snapshot, entitlementForNavItem(navId));
    const isTabEnabled = (tab) => snapshotAllows(snapshot, entitlementForTab(tab));
    const entitlementConfig = (key) => snapshot?.config?.[key] ?? {};

    /** Make another organisation the active one (server checks membership), then reload the workspace. */
    const switchTenant = async (tenantId) => {
        const res = await fetch('/api/v1/identity/context', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ tenantId }),
        }).catch(() => null);
        if (!res?.ok) return false;
        try { sessionStorage.clear(); } catch {}
        // Full document load on purpose: every in-memory cache belongs to the previous organisation.
        window.location.replace('/workspace');
        return true;
    };

    const login = async (email, password) => {
        try {
            const res = await fetch(PASSWORD_LOGIN_PATH, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password }),
            });
            if (!res.ok) return false;
            const json = await res.json();
            if (json?.user) {
                setLiveProfile(null);
                setSavedUser(json.user);
                if (typeof window !== 'undefined') {
                    storeSignedInUser(json.user);
                }
                return true;
            }
            return false;
        } catch {
            return false;
        }
    };

    const logout = async () => {
        setIsSigningOut(true);
        // Remove every cached read from memory and from this device before anything else.
        clearFetchCache();
        setFetchCacheScope(null);
        setSavedUser(null);
        setLiveProfile(null);
        if (typeof window !== 'undefined') {
            try {
                localStorage.removeItem('nucleus_user');
                TENANT_CACHE_KEYS.forEach((key) => localStorage.removeItem(key));
                localStorage.removeItem(DATA_SCOPE_KEY);
                sessionStorage.clear();
                document.cookie = 'nucleus_session=; path=/; max-age=0';
                document.cookie = 'better-auth.session_token=; path=/; max-age=0';
            } catch {}
        }
        fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
        try {
            await betterAuthSignOut();
        } catch {}
        router.replace('/login');
        if (typeof window !== 'undefined') {
            // Full document load on purpose: sign-out must drop all in-memory tenant state.
            window.location.replace('/login');
        }
    };

    // The member's own permission names from tenant/entitlements ('*' = full access); the server enforces the same list.
    const accessPermissions = Array.isArray(tenantAccess?.permissions) ? tenantAccess.permissions : null;
    const hasPermission = (permission) => {
        if (!user || !user.role || !permission) return false;
        if (user.role === 'SUPER_ADMIN' || user.role === 'ADMIN') return true;
        if (accessPermissions) return accessPermissions.includes('*') || accessPermissions.includes(permission);
        return true;
    };
    /** true/false once the member's permissions are known, null while they load (callers wait before requesting). */
    const permissionState = (permission) => (accessPermissions ? accessPermissions.includes('*') || accessPermissions.includes(permission) : null);

    const isModuleAllowed = (moduleKey, roleKey) => {
        if (!isTabEnabled(moduleKey)) return false;
        const role = roleKey || userWithTenant?.role || 'EMPLOYEE';
        if (role === PLATFORM_OPERATOR_PERSONA) return false;
        if (role === 'SUPER_ADMIN' || role === 'ADMIN') return true;
        const allowedRoles = modulePermissions[moduleKey];
        if (!allowedRoles) return true;
        return allowedRoles.includes(role);
    };

    const isConsoleAllowed = (consoleId, roleKey) => {
        if (consoleId && !isEntitled(`dashboards.${String(consoleId).toLowerCase()}`)) return false;
        const role = roleKey || userWithTenant?.role || 'EMPLOYEE';
        if (role === PLATFORM_OPERATOR_PERSONA) return false;
        // A cockpit console (S1…S10) shows only when its endpoint would serve this member (server rule, tenant/entitlements).
        // A console also shows when its dashboard (/api/v1/dashboards/sN, `boards`) would serve this member: S7/S8 are open
        // to every member, so a member without role grants still has Home (the server re-checks every request).
        const cockpitCodes = Array.isArray(tenantAccess?.cockpits) ? tenantAccess.cockpits : null;
        const boardCodes = Array.isArray(tenantAccess?.boards) ? tenantAccess.boards : [];
        const code = String(consoleId).toUpperCase();
        if (cockpitCodes && /^S\d+$/i.test(code) && !cockpitCodes.includes(code) && !boardCodes.includes(code)) return false;
        if (role === 'SUPER_ADMIN' || role === 'ADMIN') return true;
        const allowedRoles = consolePermissions[consoleId];
        if (!allowedRoles) return true;
        return allowedRoles.includes(role);
    };

    const toggleModulePermission = (moduleKey, roleKey) => {
        setModulePermissions(prev => {
            const current = prev[moduleKey] || [];
            const updated = current.includes(roleKey)
                ? current.filter(r => r !== roleKey)
                : [...current, roleKey];
            return { ...prev, [moduleKey]: updated };
        });
    };

    const toggleConsolePermission = (consoleId, roleKey) => {
        setConsolePermissions(prev => {
            const current = prev[consoleId] || [];
            const updated = current.includes(roleKey)
                ? current.filter(r => r !== roleKey)
                : [...current, roleKey];
            return { ...prev, [consoleId]: updated };
        });
    };

    const resetPermissionsToDefault = () => {
        setModulePermissions(DEFAULT_MODULE_PERMISSIONS);
        setConsolePermissions(DEFAULT_CONSOLE_PERMISSIONS);
    };

    const switchRole = (newRole) => {
        if (user) {
            user.role = newRole;
        }
    };

    const openAccessControl = () => setIsAccessControlOpen(true);
    const closeAccessControl = () => setIsAccessControlOpen(false);

    return (
        <AuthContext.Provider value={{
            user: userWithTenant,
            tenantAccess: activeIdentity ? tenantAccess : null,
            isEntitled,
            isNavItemEnabled,
            isTabEnabled,
            entitlementConfig,
            refreshTenantAccess: loadTenantAccess,
            switchTenant,
            login,
            logout,
            hasPermission,
            permissionState,
            isModuleAllowed,
            isConsoleAllowed,
            modulePermissions,
            consolePermissions,
            toggleModulePermission,
            toggleConsolePermission,
            resetPermissionsToDefault,
            switchRole,
            isAccessControlOpen,
            openAccessControl,
            closeAccessControl,
            isLoading: isLoading || Boolean(activeIdentity?.id && accessResolvedFor !== activeIdentity.id),
            isSigningOut,
        }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => useContext(AuthContext);

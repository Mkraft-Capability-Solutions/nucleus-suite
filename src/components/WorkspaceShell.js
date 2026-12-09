'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import AppWorkspace from '@/components/AppWorkspace';
import BootLoader from '@/components/Common/BootLoader';

function WorkspaceRoute() {
    const { user, isSigningOut, isLoading } = useAuth();
    const router = useRouter();
    const pathname = usePathname();

    useEffect(() => {
        // Decide only once the session check has answered: a slow check is not a signed-out visitor.
        if (isSigningOut || isLoading) return;
        if (!user && pathname !== '/login') {
            router.replace('/login');
        } else if (user && pathname === '/login') {
            router.replace('/workspace');
        }
    }, [user, pathname, router, isSigningOut, isLoading]);

    // Session still resolving, or signed out and being sent to /login: show the boot loader, never a blank page.
    if (!user) {
        return <BootLoader />;
    }

    return <AppWorkspace />;
}

export default function WorkspaceShell() {
    return (
        <AuthProvider>
            <WorkspaceRoute />
        </AuthProvider>
    );
}

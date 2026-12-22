"use client";

import { useAuth, useSignOut } from '@/lib/auth';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { accountScope } from '@/lib/accessPolicy';
import { resolveRolePermissions } from '@/lib/permissions';
import { useAccess } from './Workspace';

// Only mount the client tools for the same account as the server session.
export default function AdminGuard({ children, uid, role }: { children: React.ReactNode; uid: string; role: string }) {
    const signOut = useSignOut();
    const { user, profile, loading } = useAuth();
    const { scope, permissions, isCTO } = useAccess();
    const router = useRouter();
    const grantKey = JSON.stringify([...permissions].sort());

    // Snapshots invalidate the layout; only its verified server session can grant access.
    useEffect(() => {
        if (user?.uid !== uid) return;
        let refreshing = false;
        const refresh = () => {
            if (!refreshing) router.refresh();
            refreshing = true;
        };
        const options = { includeMetadataChanges: true };
        const stopAccount = onSnapshot(doc(db, 'admins', uid), options, snap => {
            if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
            const data = snap.data();
            if (data?.role !== role || accountScope(data) !== scope) refresh();
        }, refresh);
        const stopRole = scope === 'admin' && !isCTO ? onSnapshot(doc(db, 'club_roles', role), options, snap => {
            if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
            const grants = resolveRolePermissions({ id: role, permissions: snap.get('permissions') });
            if (!snap.exists() || JSON.stringify(grants.sort()) !== grantKey) refresh();
        }, refresh) : undefined;
        return () => { stopAccount(); stopRole?.(); };
    }, [uid, user?.uid, role, scope, grantKey, isCTO, router]);
    if (loading) return <main role="status" className="p-8 text-white">Loading admin dashboard…</main>;
    if (!user || user.uid !== uid || !profile) return (
        <main className="p-8 text-white">
            <p>Sign in again to continue.</p>
            <button className="mt-4 rounded-lg bg-blue-700 px-5 py-3" onClick={async () => {
                if (await signOut())
                    window.location.replace('/auth/login');
            }}>Return to sign in</button>
        </main>
    );
    return <>{children}</>;
}

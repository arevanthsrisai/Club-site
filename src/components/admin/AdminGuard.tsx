"use client";

import { useAuth, useSignOut } from '@/lib/auth';

// Only mount the client tools for the same account as the server session.
export default function AdminGuard({ children, uid }: { children: React.ReactNode; uid: string }) {
    const signOut = useSignOut();
    const { user, profile, loading } = useAuth();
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

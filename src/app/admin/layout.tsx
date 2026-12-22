import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { SESSION_COOKIE, sessionAccount } from '@/lib/workspaceSession';
import { workspacePath, canOpen } from '@/lib/accessPolicy';
import { WorkspaceProvider } from '@/components/admin/Workspace';
import type { Metadata } from "next";
import AdminGuard from "@/components/admin/AdminGuard";
import AdminShell from "@/components/admin/AdminShell";

export const metadata: Metadata = {
    title: { absolute: "ReLU Admin", template: "%s | ReLU Admin" },
    robots: { index: false, follow: false },
};

export default async function AdminLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const base = workspacePath(process.env.ADMIN_ENTRY_SEGMENT);
    const page = (await headers()).get('x-workspace-page');
    if (!page || !base) notFound();
    const account = await sessionAccount((await cookies()).get(SESSION_COOKIE)?.value);
    if (!account || !canOpen(account, page)) notFound();
    return (
        <WorkspaceProvider base={base} account={{ scope: account.scope, permissions: account.permissions, isCTO: account.isCTO }}>
            <AdminGuard key={JSON.stringify([account.uid, account.role, account.scope, account.permissions])} uid={account.uid} role={account.role}>
                <AdminShell>{children}</AdminShell>
            </AdminGuard>
        </WorkspaceProvider>
    );
}

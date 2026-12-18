"use client";

import { createContext, useContext } from 'react';
import Link from 'next/link';

import { canOpen, type AccountScope } from '@/lib/accessPolicy';

const Access = createContext<{scope: AccountScope; isCTO: boolean; permissions: string[]}>({scope:null,isCTO:false,permissions:[]});
export const useAccess = () => useContext(Access);
const Base = createContext('');
export const useWorkspace = () => useContext(Base);

export function WorkspaceProvider({ base, children, account }: { account: React.ContextType<typeof Access>; base: string; children: React.ReactNode }) {
    return <Base.Provider value={base}><Access.Provider value={account}>{children}</Access.Provider></Base.Provider>;
}

export default function WorkspaceLink({ href, ...props }: React.ComponentProps<typeof Link>) {
    const base = useWorkspace();
    const account = useAccess();
    if (typeof href === 'string' && href.startsWith('~') && !canOpen(account, href.slice(1).split('?')[0] || '/')) return null;
    const destination = typeof href === 'string' && (href === '~' || href.startsWith('~/')) ? base + href.slice(1) : href;
    return <Link {...props} href={destination} prefetch={false} />;
}

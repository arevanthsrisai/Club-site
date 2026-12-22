export function workspacePath(value?: string): string | null {
    return value && /^[a-zA-Z0-9][a-zA-Z0-9_-]{11,63}$/.test(value) ? `/${value}` : null;
}

export type AccountScope = 'admin' | 'former' | 'onboarding' | null;

export function accountScope(data?: Record<string, unknown>): AccountScope {
    if (!data || typeof data.role !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(data.role)) return null;
    if (data.role === 'pending' && (data.status == null || data.status === 'pending')) return 'onboarding';
    if (data.status === 'onboarding' && !('exCoreAt' in data)) return 'onboarding';
    if (data.status !== 'active' || data.role === 'pending') return null;
    if (data.role === 'ExCoreMember' || 'exCoreAt' in data) return 'former';
    if (data.role === 'CTO') return 'admin';
    const start = (data.approvedAt ?? data.createdAt) as { toMillis?: () => number } | undefined;
    const since = start?.toMillis?.();
    const now = Date.now();
    return since && since <= now && now - since < 730 * 86400000 ? 'admin' : null;
}

export function mayVisit(scope: AccountScope, path: string): boolean {
    if (scope === 'former') return path === '/profile' || path === '/ex-core/settings';
    if (scope === 'onboarding') return path === '/onboarding';
    return scope === 'admin';
}

export const SESSION_SECONDS = 8 * 3600;

export function isRecent(authTime: number, seconds = 600) {
    const age = Date.now() / 1000 - authTime;
    return Number.isFinite(age) && age >= -30 && age <= seconds;
}

// A title or display rank is not a capability. Unknown routes fail closed.
export function canOpen(account: {scope: AccountScope; isCTO: boolean; permissions: string[]} | null, path: string) {
    if (!account || !mayVisit(account.scope, path)) return false;
    if (account.scope !== 'admin') return true;
    if (account.isCTO) return true;
    const section = path.split('/')[1];
    const has = (...ids:string[]) => ids.some(key => account.permissions.includes(key));
    if (section === 'forms' && !has('forms.manage','events.manage')) {
        if (path === '/forms/new') return has('forms.create');
        if (path === '/forms/registrations') return has('forms.view','forms.export','forms.approve');
        if (/^\/forms\/[^/]+\/edit$/.test(path)) return has('forms.edit');
    }
    if (section === 'events' && !has('events.manage')) {
        if (path === '/events/new') return has('events.create');
        if (path === '/events/lifecycle') return false;
        if (path.endsWith('/registrations')) return has('events.export','events.approve','events.attendance');
        if (path.endsWith('/attendance')) return has('events.attendance');
        if (path.endsWith('/feedback')) return false;
        if (/^\/events\/[^/]+$/.test(path)) return has('events.edit');
    }
    if (['', 'profile', 'team'].includes(section)) return true;
    const grants: Record<string, string[]> = {
        events: ['events.manage', 'events.view', 'events.create', 'events.export', 'events.edit', 'events.delete', 'events.approve', 'events.attendance'],
        forms: ['events.manage', 'forms.manage', 'forms.export', 'forms.view', 'forms.create', 'forms.edit', 'forms.approve', 'forms.delete'],
        invitations: ['events.manage'], students: ['students.view'],
        resources: ['resources.manage'], gallery: ['gallery.manage'],
        'image-stash': ['gallery.manage'], messages: ['messages.manage'],
        logs: ['audit.view'], alumni: ['alumni.manage'], 'ex-core': ['excore.manage'],
        settings: ['settings.manage'],
    };
    return Object.hasOwn(grants, section) && grants[section].some(key => account.permissions.includes(key));
}

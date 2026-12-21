// Development-only restriction. Never grants access or replaces Firebase rules.
export const preview = process.env.NEXT_PUBLIC_RELU_PREVIEW === 'readonly';

export function assertWritable() {
    if (preview) throw new Error('Read-only Firebase preview. Use the emulator to make changes.');
}

const reads = new Set([
    '/api/health', '/api/avatars', '/api/events/next', '/api/gallery/status',
    '/api/admin/students', '/api/admin/team-directory', '/api/birthday-send',
    '/api/ex-core', '/api/ex-core/self',
]);
export function previewAllows(path: string, method: string) {
    if (path === '/api/session') return ['GET', 'POST', 'DELETE'].includes(method);
    if (method !== 'GET' && method !== 'HEAD') return false;
    if (path.toLowerCase().startsWith('/api/')) return reads.has(path);
    return !path.startsWith('/auth/') || path === '/auth/login';
}

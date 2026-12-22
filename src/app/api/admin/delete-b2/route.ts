import { NextResponse } from 'next/server';
import { getAdminContext, hasPermission, unauthorized, forbidden, logServerActivity } from '@/lib/serverAuthz';
import { getStorageConfig, deleteObjectPermanent } from '@/lib/objectStorage';
import { extractMediaKey, validateKey, validateLegacyRootKey } from '@/lib/storageValidation';

export const dynamic = 'force-dynamic';

/**
 * Validates a storage key for deletion. Accepts both:
 * 1. Namespaced keys (gallery/, profiles/, etc.) — the standard format
 * 2. Legacy root-level UUID keys — for cleanup of pre-migration objects
 *
 * Legacy keys are only accepted for backward compatibility during the
 * migration cleanup phase. New uploads must use namespaced keys.
 */
function validateDeletionKey(key: string): boolean {
    // Standard namespaced keys
    if (validateKey(key)) return true;
    // Legacy root-level UUID keys (cleanup only)
    if (validateLegacyRootKey(key)) return true;
    return false;
}

/**
 * Sanitized key for logging — strips sensitive path details.
 */
function sanitizeKeyForLog(key: string): string {
    // Log only the prefix, not the full key
    const parts = key.replace(/^\//, '').split('/');
    if (parts.length >= 2) return `${parts[0]}/...`;
    return '[legacy-root-key]';
}

/**
 * Deletes an arbitrary B2 object by its delivery URL or key.
 *
 * Auth: Firebase ID token required; caller must be an approved admin.
 * The key is validated against our B2 namespace regex before any deletion
 * attempt. Accepts both namespaced keys and legacy root-level UUID keys
 * (for migration cleanup).
 */
export async function POST(request: Request) {
    // Check the specific namespace after validating the request key below.
    const ctx = await getAdminContext(request, 'recent');
    if (!ctx) return unauthorized();
    const mediaPerms = ['gallery.manage', 'resources.manage'];
    if (!mediaPerms.some(p => hasPermission(ctx, p))) return forbidden('gallery.manage | resources.manage');

    const config = getStorageConfig();
    if (!config) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });

    const body = await request.json().catch(() => null);
    const key = extractMediaKey(body?.url ?? body?.key, request.url);
    if (!key || !validateDeletionKey(key)) {
        return NextResponse.json({ error: 'Invalid storage key.' }, { status: 400 });
    }

    const namespace = key.replace(/^\//, '').split('/')[0];
    if (['profiles', 'team_profiles', 'avatars'].includes(namespace) && key.replace(/^\//, '').split('/')[1] !== ctx.uid) return forbidden('avatar owner');
    // Stash deletes must go through the reference checks in /admin/images/[id].
    if (namespace === 'image-stash') return forbidden('use image stash deletion');
    if (!hasPermission(ctx, 'gallery.manage') && namespace !== 'resources' && namespace !== 'resource-thumbnails') {
        return forbidden('gallery.manage');
    }

    // Use permanent deletion to remove all versions when bucket versioning is enabled.
    try {
        await deleteObjectPermanent(config, key, true);
        await logServerActivity(ctx.uid, ctx.name, 'DELETE_STORED_OBJECT', { keyPrefix: sanitizeKeyForLog(key) });
        return NextResponse.json({ ok: true });
    } catch {
        console.error('B2 deletion failed', { uid: ctx.uid, keyPrefix: sanitizeKeyForLog(key) });
        return NextResponse.json({ error: 'Deletion from storage failed.', code: 'PermanentDeleteFailed' }, { status: 500 });
    }
}

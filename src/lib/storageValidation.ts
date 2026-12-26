/**
 * Client-safe storage key validation.
 *
 * This module contains NO imports from @aws-sdk/client-s3, sharp, or any
 * Node-only package. It can be safely imported by client components.
 */

/**
 * Regex for approved B2 object-key prefixes.
 *
 * Canonical format: {namespace}/{[ownerId]/}{uuid}-{safeName}.{ext}
 * Accepts an optional leading slash for backward compatibility with
 * legacy keys that were written with a leading slash during the
 * previous migration phase.
 */
const B2_KEY_RE = /^\/?(alumini|gallery|avatars|profiles|team_profiles|resources|event-images|event-covers|resource-thumbnails|image-stash)\/([\w-]{1,64}\/)?[\w.-]+$/;

/**
 * Validates that a key belongs to our application's B2 namespace.
 * Pure function — no server-side dependencies.
 */
export function validateKey(key: string): boolean {
    if (typeof key !== "string" || key.length > 1024) return false;
    // A terminal dot segment can be normalized by URL-based storage clients.
    return B2_KEY_RE.test(key) && !key.endsWith("/.") && !key.endsWith("/..");
}

/**
 * Validates legacy root-level keys (UUID format) for cleanup operations.
 *
 * This is used ONLY for cleaning up orphaned objects from the migration era.
 * New uploads are never allowed at the root level.
 *
 * Pattern: /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}-[\w.-]+$/
 */
export function validateLegacyRootKey(key: string): boolean {
    if (typeof key !== "string" || key.length > 1024) return false;
    return /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}-[\w.-]+$/.test(key);
}

/** Recovery source videos are permission-gated on every delivery path. */
export function isRestrictedRecoveryKey(key: string): boolean {
    return /^\/?gallery\/[\w-]+\/[0-9a-f-]{36}-private-original\.(mp4|webm)$/i.test(key);
}

/** Includes old flat gallery/ keys; keep the original slash for exact B2 lookups. */
export function isGalleryObjectKey(key: string): boolean {
    return validateKey(key) && /^\/?gallery\//.test(key);
}

/** Do not interpret arbitrary external URL query parameters as local storage keys. */
export function extractMediaKey(value: unknown, requestUrl: string): string | null {
    if (typeof value !== "string" || !value || value.length > 4096) return null;
    if (!value.includes("?")) return value;
    try {
        const origin = new URL(requestUrl).origin;
        const url = new URL(value, origin);
        if (url.origin !== origin || url.username || url.password || url.pathname !== "/api/gallery/media") return null;
        const keys = url.searchParams.getAll("key");
        return keys.length === 1 ? keys[0] : null;
    } catch {
        return null;
    }
}
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import { validateKey as validateKeyImpl, validateLegacyRootKey } from "@/lib/storageValidation";
export { validateKeyImpl as validateKey };

/**
 * S3-compatible object storage for the event gallery, backed by Backblaze B2
 * (its S3-compatible API).
 *
 * Required environment variables (documented in .env.example):
 *
 *   B2_S3_ENDPOINT        S3 endpoint from the bucket's details, e.g.
 *                         https://s3.us-west-004.backblazeb2.com (no guess — read it)
 *   B2_REGION             region/subdomain part, e.g. us-west-004
 *   B2_BUCKET_NAME        dedicated gallery bucket
 *   B2_APPLICATION_KEY_ID application key ID (least-privilege key)
 *   B2_APPLICATION_KEY    the application key secret (never exposed client-side)
 *
 * B2 buckets are private: gallery media is delivered through the same-origin
 * server route /api/gallery/media (see route), which reads the object with the
 * server-side client and attaches delivery headers. Unique object keys do
 * not establish publication or shared-cache eligibility.
 */

export type StorageProvider = "b2";

export interface StorageConfig {
    provider: StorageProvider;
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucketName: string;
}

const B2_ENV_KEYS = ["B2_S3_ENDPOINT", "B2_REGION", "B2_BUCKET_NAME", "B2_APPLICATION_KEY_ID", "B2_APPLICATION_KEY"] as const;

/** Exported only for tests: the module has no other reason to expose its key names. */
export const STORAGE_ENV_KEYS = { b2: B2_ENV_KEYS };

/** Bind signed requests to the configured B2 region, not an arbitrary HTTPS origin. */
export function isB2Endpoint(endpoint: string, region: string): boolean {
    return /^[a-z0-9-]+$/.test(region) && endpoint === `https://s3.${region}.backblazeb2.com`;
}

function getB2Config(): StorageConfig | null {
    const endpoint = process.env.B2_S3_ENDPOINT?.replace(/\/+$/, "");
    const region = process.env.B2_REGION;
    const bucketName = process.env.B2_BUCKET_NAME;
    const accessKeyId = process.env.B2_APPLICATION_KEY_ID;
    const secretAccessKey = process.env.B2_APPLICATION_KEY;
    if (!endpoint || !region || !bucketName || !accessKeyId || !secretAccessKey) return null;
    if (!isB2Endpoint(endpoint, region)) return null;
    return { provider: "b2", endpoint, region, accessKeyId, secretAccessKey, bucketName };
}

export function getStorageConfig(): StorageConfig | null {
    return getB2Config();
}

let lastClient: { config: StorageConfig; client: S3Client } | undefined;
function getClient(config: StorageConfig): S3Client {
    if (lastClient && lastClient.config.provider === config.provider &&
        lastClient.config.endpoint === config.endpoint && lastClient.config.region === config.region &&
        lastClient.config.accessKeyId === config.accessKeyId && lastClient.config.secretAccessKey === config.secretAccessKey) {
        return lastClient.client;
    }
    const client = new S3Client({
        region: config.region,
        endpoint: config.endpoint,
        credentials: {
            accessKeyId: config.accessKeyId,
            secretAccessKey: config.secretAccessKey,
        },
    });
    lastClient = { config, client };
    return client;
}

export type GalleryMediaType = "image" | "video" | "pdf";

export const MAX_GALLERY_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB — generous but bounded

/**
 * Sniff the actual file content from magic bytes; never trust the browser's MIME type.
 * Returns { type, contentType } or null for unsupported content.
 */
export function sniffMedia(buf: Uint8Array, browserType: string): { type: GalleryMediaType; contentType: string } | null {
    const startsWith = (arr: number[]) => arr.every((b, i) => buf[i] === b);
    const asciiAt = (i: number, s: string) => buf.length >= i + s.length && s === String.fromCharCode(...buf.slice(i, i + s.length));

    if (startsWith([0xff, 0xd8, 0xff])) return { type: "image", contentType: "image/jpeg" };
    if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: "image", contentType: "image/png" };
    if (startsWith([0x47, 0x49, 0x46, 0x38])) return { type: "image", contentType: "image/gif" };
    if (startsWith([0x52, 0x49, 0x46, 0x46]) && asciiAt(8, "WEBP")) return { type: "image", contentType: "image/webp" };
    if (startsWith([0x1b, 0x29, 0x43, 0x3a])) return { type: "image", contentType: "image/avif" };
    if (asciiAt(4, "ftyp")) return { type: "video", contentType: "video/mp4" };
    if (startsWith([0x1a, 0x45, 0xdf, 0xa3])) return { type: "video", contentType: "video/webm" };
    if (startsWith([0x25, 0x50, 0x44, 0x46])) return { type: "pdf", contentType: "application/pdf" };
    return null;
}

/**
 * Builds a safe, unique object key. Restricts the base path, strips traversal
 * characters from the filename, and always ends with a uuid so distinct
 * uploads never share a cache key.
 */
export function buildGalleryKey(eventId: string, filename: string, ext: string): string | null {
    if (!/^[\w-]{1,64}$/.test(eventId)) return null; // Firestore doc ids are [A-Za-z0-9-_]
    const safeName = filename.replace(/[^\w.-]+/g, "-").slice(0, 80).replace(/^[.-]+/, "") || "file";
    const key = `gallery/${eventId}/${randomUUID()}-${safeName}${ext}`;
    return validateGalleryKey(key) ? key : null;
}

export function validateGalleryKey(key: string): boolean {
    // Only allow access to objects inside our gallery/ prefix.
    return validateKeyImpl(key) && /^gallery\/[\w-]{1,64}\//.test(key);
}

/** Uploads the object unchanged and returns its public delivery URL. */
export async function uploadObject(config: StorageConfig, key: string, body: Buffer, contentType: string, abortSignal?: AbortSignal): Promise<string> {
    if (!validateKeyImpl(key) || key.startsWith("/") || !extFor(contentType)) throw new Error("Invalid media upload.");
    if (body && body.length > MAX_GALLERY_UPLOAD_BYTES) throw new Error("Media upload exceeds the size limit.");
    if (!body || body.length === 0) {
        throw new Error("Cannot upload a zero-byte object");
    }
    const client = getClient(config);
    await client.send(new PutObjectCommand({
        Bucket: config.bucketName,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: "private, no-store", // Publication is decided at delivery, not upload.
    }), { abortSignal });
    // Private-bucket delivery (B2): served through the same-origin media route,
    // which validates the key and streams the object with correct headers.
    return `/api/gallery/media?key=${encodeURIComponent(key)}`;
}



async function listExactVersions(client: S3Client, config: StorageConfig, key: string) {
    const cursors = new Set<string>();
    // List all versions (including delete markers) for the exact key.
    let keyMarker: string | undefined;
    let versionIdMarker: string | undefined;
    let hasMore = true;
    const toDelete: { Key: string; VersionId: string }[] = [];
    while (hasMore) {
        const res = await client.send(new ListObjectVersionsCommand({
            Bucket: config.bucketName,
            Prefix: key,
            KeyMarker: keyMarker,
            VersionIdMarker: versionIdMarker,
        }));
        for (const v of [...(res.Versions ?? []), ...(res.DeleteMarkers ?? [])]) {
            if (v.Key !== key) continue;
            if (!v.VersionId) throw new Error("Missing object version ID.");
            toDelete.push({ Key: key, VersionId: v.VersionId });
        }
        hasMore = !!res.IsTruncated;
        keyMarker = res.NextKeyMarker;
        versionIdMarker = res.NextVersionIdMarker;
        if (hasMore) {
            const cursor = JSON.stringify([keyMarker, versionIdMarker]);
            if (!keyMarker || cursors.has(cursor)) throw new Error("Invalid object version cursor.");
            cursors.add(cursor);
        }
    }
    return toDelete;
}

export async function deleteObjectPermanent(config: StorageConfig, key: string, _force = false, verify = false): Promise<void> {
    if (!validateKeyImpl(key) && !validateLegacyRootKey(key)) throw new Error("Invalid deletion key.");
    const client = getClient(config);
    const toDelete = await listExactVersions(client, config, key);
    // Delete each version only after listing completed without errors.
    for (const item of toDelete) {
        await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: item.Key, VersionId: item.VersionId }));
    }
    if (verify && (await listExactVersions(client, config, key)).length > 0) {
        throw new Error("Object versions remain after deletion.");
    }
    // Deliberately NO final version-id-less DeleteObject here. On Backblaze B2
    // that call NEVER erases data: it creates a permanent "hide marker" that
    // is invisible to every object listing yet shows up in the B2 web console
    // as an immortal "0 bytes" ghost row — even for keys that never existed
    // or whose versions were just removed above. Every real byte was already
    // deleted by the version loop, so stopping here keeps the console clean
    // (regression-tested by tests/storage-tombstone-delete.test.mjs).
}

export async function deleteObject(config: StorageConfig, key: string): Promise<void> {
    if (!validateKeyImpl(key)) throw new Error("Invalid deletion key.");
    const client = getClient(config);
    await client.send(new DeleteObjectCommand({ Bucket: config.bucketName, Key: key }));
}

/** Stream public downloads, including large migrated files, without buffering them in the app. */
export async function streamObject(config: StorageConfig, key: string, rangeHeader?: string) {
    if (!validateKeyImpl(key)) return null;
    try {
        const res = await getClient(config).send(new GetObjectCommand({
            Bucket: config.bucketName, Key: key,
            ...(rangeHeader ? { Range: rangeHeader } : {}),
        }));
        if (!res.Body) return null;
        return {
            body: res.Body.transformToWebStream(), contentType: res.ContentType,
            contentLength: res.ContentLength, contentRange: res.ContentRange,
        };
    } catch {
        return null;
    }
}

/** Only processing jobs need a complete in-memory copy. Fail closed on unbounded reads. */
export async function getObject(config: StorageConfig, key: string, rangeHeader?: string) {
    const object = await streamObject(config, key, rangeHeader);
    if (!object) return null;
    if (!object.contentLength || object.contentLength > MAX_GALLERY_UPLOAD_BYTES) {
        await object.body.cancel();
        return null;
    }
    try {
        const body = Buffer.from(await new Response(object.body).arrayBuffer());
        if (body.length !== object.contentLength) return null;
        return { body, contentType: object.contentType };
    } catch {
        return null;
    }
}

export async function headObject(config: StorageConfig, key: string): Promise<{ contentLength?: number; contentType?: string } | null> {
    if (!validateKeyImpl(key)) return null;
    try {
        const client = getClient(config);
        const res = await client.send(new HeadObjectCommand({ Bucket: config.bucketName, Key: key }));
        return { contentLength: res.ContentLength, contentType: res.ContentType };
    } catch {
        return null;
    }
}

/**
 * Losslessly recompresses image bytes where a lossless format helps:
 * PNG (and AVIF/TIFF inputs) are re-encoded as WebP lossless — pixel-identical
 * output, typically 40-60% smaller on disk. JPEG and everything else is
 * returned untouched because re-encoding lossy formats cannot be done without
 * quality loss, and the user asked for none.
 *
 * Returns the best of { original bytes, lossless WebP } by absolute file size,
 * plus its content type and the extension that goes into the object key.
 */
export async function losslesslyOptimize(
    body: Buffer,
    contentType: string,
): Promise<{ data: Buffer; contentType: string; ext: string }> {
    const pngLike = contentType === "image/png" || contentType === "image/avif" || contentType === "image/tiff";
    const isGif = contentType === "image/gif";
    if (!pngLike && !isGif) return { data: body, contentType, ext: extFor(contentType) };

    try {
        const sharp = (await import("sharp")).default;
        if (isGif) {
            // Detect animated GIFs (multi-frame). Single-frame GIFs are left untouched.
            const meta = await sharp(body).metadata();
            const animated = (meta.pages ?? 1) > 1;
            if (!animated) return { data: body, contentType, ext: extFor(contentType) };

            // Preserve animation, frame timing, frame count and looping.
            // Prefer animated WebP when it yields a meaningful size reduction.
            const loop = meta.loop ?? 0;
            const delays = meta.delay;

            // 1) Lossless animated WebP.
            try {
                const lossless = await sharp(body, { animated: true })
                    .webp({ lossless: true, effort: 4, loop, delay: delays })
                    .toBuffer();
                if (lossless.length > 0 && lossless.length < body.length) {
                    return { data: lossless, contentType: "image/webp", ext: extFor("image/webp") };
                }
            } catch (e) {
                console.warn("Lossless animated WebP skipped:", e);
            }

            // 2) Lossy animated WebP (quality 80) if it beats the original.
            try {
                const lossy = await sharp(body, { animated: true })
                    .webp({ quality: 80, effort: 4, loop, delay: delays })
                    .toBuffer();
                if (lossy.length > 0 && lossy.length < body.length) {
                    return { data: lossy, contentType: "image/webp", ext: extFor("image/webp") };
                }
            } catch (e) {
                console.warn("Lossy animated WebP skipped:", e);
            }

            // Fallback: original GIF preserved.
            return { data: body, contentType, ext: extFor(contentType) };
        }

        const lossless = await sharp(body)
            .webp({ lossless: true, effort: 4 })
            .toBuffer();
        if (lossless.length > 0 && lossless.length < body.length) {
            return { data: lossless, contentType: "image/webp", ext: extFor("image/webp") };
        }
    } catch (error) {
        // Recoding is an optimization, never a gate: fall back to the original bytes on any failure.
        console.warn("Lossless WebP optimization skipped:", error);
    }
    return { data: body, contentType, ext: extFor(contentType) };
}

export function extFor(contentType: string): string {
    switch (contentType) {
        case "image/jpeg": return ".jpg";
        case "image/png": return ".png";
        case "image/gif": return ".gif";
        case "image/webp": return ".webp";
        case "image/avif": return ".avif";
        case "video/mp4": return ".mp4";
        case "video/webm": return ".webm";
        case "application/pdf": return ".pdf";
        default: return "";
    }
}
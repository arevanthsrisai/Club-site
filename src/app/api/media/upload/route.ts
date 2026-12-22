import { compressVideo } from "@/lib/videoCompress";
import { optimizeImage } from "@/lib/mediaImages";
import { MediaUploadError, readMediaForm, sniffMediaUpload } from '@/lib/mediaUploadServer';
import { NextResponse } from 'next/server';
import { getAdminContext, hasPermission, unauthorized, forbidden, logServerActivity } from '@/lib/serverAuthz';
import {
    getStorageConfig, validateKey, uploadObject, MAX_GALLERY_UPLOAD_BYTES,
    extFor,
} from '@/lib/objectStorage';
import { generateVideoThumbnail } from '@/lib/videoThumbnail';

export const dynamic = 'force-dynamic';

/** Approved upload namespaces for B2 object keys. */
const ALLOWED_PATHS = [
    'profiles',
    'avatars',
    'team_profiles',
    'gallery',
    'event-covers',
    'event-images',
    'resources',
    'resources/pdfs',
    'resources/images',
    'resource-thumbnails',
] as const;

type AllowedPath = typeof ALLOWED_PATHS[number];

function isValidPath(path: string): path is AllowedPath {
    return ALLOWED_PATHS.includes(path as AllowedPath);
}

function sanitizeFilename(name: string): string {
    return name.replace(/[^\w.-]+/g, '-').slice(0, 80).replace(/^[.-]+/, '') || 'file';
}

/**
 * Admin media upload to Backblaze B2. Serves every approved namespace
 * (profiles, avatars, team_profiles, gallery, event-covers, event-images,
 * resources, resource-thumbnails).
 *
 * Authorize the selected namespace server-side. Personal images are isolated
 * by the verified UID, never a folder supplied by the browser.
 *
 * Content is validated by magic bytes; the browser's MIME type is ignored.
 * Object keys are server-generated `<path>/<uuid>-<safeName><ext>` so an
 * upload can never overwrite another admin's object.
 *
 * Returns a private-bucket-safe delivery URL (/api/gallery/media?key=…).
 */
export async function POST(request: Request) {
    try {
        // Authentication + authorization (server-side; never client-checked).
        const ctx = await getAdminContext(request);
        if (!ctx) return unauthorized();
        const onboarding = ctx.scope === 'onboarding' && ctx.role !== 'pending';
        if (!ctx.isAdmin && !ctx.isExCore && !onboarding) return forbidden('approved account');

        const { file, value: path } = await readMediaForm(request, 'path');

        // Validate namespace
        if (!isValidPath(path)) {
            return NextResponse.json({
                error: `Invalid upload path. Allowed: ${ALLOWED_PATHS.join(', ')}`
            }, { status: 400 });
        }

        const personal = ['profiles', 'avatars', 'team_profiles'].includes(path);
        const eventImage = path === 'event-images' || path === 'event-covers';
        const resource = path === 'resource-thumbnails' || path === 'resources' || path.startsWith('resources/');
        if (personal) {
            if (!/^[\w-]{1,64}$/.test(ctx.uid || '') ||
                (ctx.isExCore && path === 'team_profiles') || (onboarding && path !== 'team_profiles')) {
                return forbidden('personal image');
            }
        } else if (eventImage) {
            if (!['gallery.manage', 'events.manage', 'events.create', 'events.edit'].some(grant => hasPermission(ctx, grant))) return forbidden('event image upload');
        } else if (resource) {
            if (!hasPermission(ctx, 'gallery.manage') && !hasPermission(ctx, 'resources.manage')) return forbidden('resources.manage');
        } else if (!hasPermission(ctx, 'gallery.manage')) {
            return forbidden('gallery.manage');
        }

        const config = getStorageConfig();
        if (!config) {
            console.error('B2 environment variables not configured');
            return NextResponse.json({ error: 'Object storage is not configured. Set the B2_* environment variables (B2_S3_ENDPOINT, B2_REGION, B2_BUCKET_NAME, B2_APPLICATION_KEY_ID, B2_APPLICATION_KEY) and restart the server.' }, { status: 503 });
        }

        // Read and sniff real content — never trust the browser-provided type.
        const bytes = await file.arrayBuffer();
        const buf = Buffer.from(bytes);
        const sniffed = await sniffMediaUpload(buf);
        if (!sniffed) {
            return NextResponse.json({ error: 'Unsupported file content (jpg/png/gif/webp/avif/mp4/webm/pdf only).' }, { status: 400 });
        }

        const imageOnly = (eventImage && !hasPermission(ctx, 'gallery.manage')) || ['profiles', 'avatars', 'team_profiles', 'resource-thumbnails', 'resources/images'].includes(path);
        if ((imageOnly && sniffed.type !== 'image') || (path === 'resources/pdfs' && sniffed.type !== 'pdf')) {
            return NextResponse.json({ error: 'File type is not allowed for this upload path.' }, { status: 400 });
        }

        const video = sniffed.type === 'video' ? await compressVideo(buf, sniffed.contentType, false) : null;
        const normalized = video?.data?.length && video.data.length <= MAX_GALLERY_UPLOAD_BYTES;
        const optimized = sniffed.type === 'image'
            ? await optimizeImage(buf, path)
            : normalized && video?.data ? { data: video.data, contentType: video.contentType }
            : { data: buf, contentType: sniffed.contentType };

        // Server-generated, traversal-proof object key: {path}/{uuid}-{safeName}{ext}
        const safeName = sanitizeFilename(file.name.replace(/\.[^.]+$/, ''));
        const ext = extFor(optimized.contentType) || extFor(sniffed.contentType) || '.bin';
        const folder = personal ? `${path}/${ctx.uid}` : path;
        const key = `${folder}/${crypto.randomUUID()}-${safeName}${ext}`;
        if (!validateKey(key)) {
            return NextResponse.json({ error: 'Generated object key failed validation.' }, { status: 500 });
        }

        // Publish the primary first so a failed write cannot orphan a poster.
        await uploadObject(config, key, optimized.data, optimized.contentType);
        let videoThumbnailKey: string | undefined;
        if (sniffed.type === 'video') {
            try {
                const thumb = await generateVideoThumbnail(buf, sniffed.contentType);
                if (thumb) {
                    const thumbKey = `${path}/${crypto.randomUUID()}-${safeName}-thumb${thumb.ext}`;
                    if (validateKey(thumbKey)) {
                        await uploadObject(config, thumbKey, thumb.data, thumb.contentType);
                        videoThumbnailKey = thumbKey;
                    }
                }
            } catch {
                // Thumbnail generation is best-effort; the video itself still uploads.
                console.warn('Video thumbnail generation skipped.');
            }
        }

        await logServerActivity(ctx.uid, ctx.name, 'Uploaded media', { namespace: path, contentType: optimized.contentType, key });

        // Return protected delivery URL
        const mediaUrl = `/api/gallery/media?key=${encodeURIComponent(key)}`;

        return NextResponse.json({ url: mediaUrl, key, ...(video ? {processingStatus: normalized && videoThumbnailKey ? 'done' : 'partial'} : {}), ...(videoThumbnailKey ? { thumbnailKey: videoThumbnailKey } : {}) }, { status: 200 });

    } catch (error) {
        if (error instanceof MediaUploadError) return NextResponse.json({ error: error.message }, { status: error.status });
        console.error('Media upload failed.');
        return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 });
    }
}

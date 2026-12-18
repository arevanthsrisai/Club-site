import { mobileVideoKey } from "@/lib/mediaVariants";
import { publishPhoto } from "@/lib/mediaImages";
import { MediaUploadError, readMediaForm, sniffMediaUpload } from "@/lib/mediaUploadServer";
import { NextResponse } from "next/server";
import { verifyAuthToken } from "@/lib/serverAuth";
import { getAdminContext, hasPermission, logServerActivity } from "@/lib/serverAuthz";
import {
    MAX_GALLERY_UPLOAD_BYTES, deleteObjectPermanent, getStorageConfig, buildGalleryKey, uploadObject, losslesslyOptimize,
} from "@/lib/objectStorage";
import { compressVideo } from "@/lib/videoCompress";
import { generateVideoThumbnail } from "@/lib/videoThumbnail";

/**
 * Server-side gallery upload to Backblaze B2.
 *
 * Auth: Firebase ID token required; the caller must be an approved admin
 * holding "gallery.manage" (CTO always qualifies) — never client-checked.
 * Input: multipart/form-data { file, eventId }.
 *
 * Gallery photos use a sanitized master and versioned WebP previews.
 *
 * Videos are normalized with FFmpeg into browser-compatible H.264/AAC MP4
 * (faststart, metadata removed) and get a generated poster thumbnail.
 * Processing results — including failures — are reported in the response so
 * the client can mark the item honestly; the original bytes are preserved in
 * B2 under a restricted recovery key when normalized bytes differ. A failed
 * transcode keeps the accepted source as the playable partial result.
 */
export async function POST(request: Request) {
    const auth = await verifyAuthToken(request);
    if (!auth) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

    // Server-side admin authorization (permission catalog, fail-closed).
    const ctx = await getAdminContext(request);
    if (!ctx || !ctx.isAdmin) return NextResponse.json({ error: "Only approved admins can upload gallery media." }, { status: 403 });
    if (!hasPermission(ctx, "gallery.manage")) return NextResponse.json({ error: "Forbidden: requires the \"gallery.manage\" permission" }, { status: 403 });

    const config = getStorageConfig();
    if (!config) return NextResponse.json({ error: "Gallery object storage is not configured. Set the B2_* environment variables (B2_S3_ENDPOINT, B2_REGION, B2_BUCKET_NAME, B2_APPLICATION_KEY_ID, B2_APPLICATION_KEY) and restart the server." }, { status: 503 });

    let upload;
    try {
        upload = await readMediaForm(request, "eventId");
    } catch (error) {
        if (error instanceof MediaUploadError) return NextResponse.json({ error: error.message }, { status: error.status });
        return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });
    }
    const { file, value } = upload;
    const eventIdClean = value.trim();
    if (!/^[\w-]{1,64}$/.test(eventIdClean)) {
        return NextResponse.json({ error: "Invalid event reference." }, { status: 400 });
    }

    // Validate real content, not the browser-provided MIME type.
    const buf = Buffer.from(await file.arrayBuffer());
    const sniffed = await sniffMediaUpload(buf);
    if (!sniffed) return NextResponse.json({ error: "Unsupported media type (jpg/png/gif/webp/avif/mp4/webm/pdf)." }, { status: 400 });

    const baseName = file.name.replace(/\.[^.]+$/, "");

    if (sniffed.type === "image") {
        try {
            const photo = await publishPhoto(config, eventIdClean, buf);
            await logServerActivity(ctx.uid, ctx.name, "Uploaded gallery media", { namespace: "gallery", contentType: photo.contentType, key: photo.key });
            return NextResponse.json({ ...photo, originalSize: buf.length, lossless: false, processingStatus: "done" });
        } catch {
            return NextResponse.json({ error: "Could not process or store the photo. Try again." }, { status: 500 });
        }
    }

    if (sniffed.type !== "video") {
        const optimized = await losslesslyOptimize(buf, sniffed.contentType);
        const key = buildGalleryKey(eventIdClean, baseName, optimized.ext);
        if (!key) return NextResponse.json({ error: "Invalid event reference." }, { status: 400 });

        try {
            const url = await uploadObject(config, key, optimized.data, optimized.contentType);
            await logServerActivity(ctx.uid, ctx.name, "Uploaded gallery media", { namespace: "gallery", contentType: optimized.contentType, key });
            return NextResponse.json({
                url, key, contentType: optimized.contentType,
                originalSize: buf.length, storedSize: optimized.data.length,
                lossless: optimized.contentType === "image/webp" && optimized.contentType !== sniffed.contentType,
                processingStatus: "done",
            });
        } catch {
            console.error("Gallery upload failed.");
            return NextResponse.json({ error: "Upload to storage failed. Please try again." }, { status: 500 });
        }
    }

    // --------------------------------- video ---------------------------------
    // Processing runs entirely server-side; the browser cannot spoof codecs.
    const result = await compressVideo(buf, sniffed.contentType);
    let stored = result.data;         // H.264/AAC MP4 (playable in every browser)
    let storedContentType = result.contentType;
    let originalKey: string | undefined;
    let processingStatus: "done" | "partial" = "done";
    let processingError: string | undefined;

    if (!stored || stored.length === 0 || stored.length > MAX_GALLERY_UPLOAD_BYTES) {
        // Compression failed: keep the original usable rather than rejecting
        // the upload — the media still plays for webm/mp4 sources; document
        // the honest status so the UI never claims full success.
        processingStatus = "partial";
        processingError = "Video processing failed. The original file was stored.";
        stored = buf;
        storedContentType = sniffed.contentType;
    }

    // Preserve the original verbatim when the stored output differs (recovery
    // and future reprocessing without a re-upload).
    if (!stored.equals(buf)) {
        try {
            const origKey = buildGalleryKey(eventIdClean, "private-original", extForVideo(sniffed.contentType));
            if (origKey) {
                await uploadObject(config, origKey, buf, sniffed.contentType);
                originalKey = origKey;
            }
        } catch {
            console.warn("Original video preservation failed (continuing).");
        }
    }

    let alternate: string | undefined;
    let masterKey: string | undefined;
    if (processingStatus === "done" && result.mobileData?.length && result.mobileData.length < stored.length) {
        const candidate = buildGalleryKey(eventIdClean, "v1", ".mp4");
        const mobileKey = candidate && mobileVideoKey(candidate);
        if (candidate && mobileKey) {
            try {
                await uploadObject(config, mobileKey, result.mobileData, "video/mp4");
                alternate = mobileKey;
                masterKey = candidate;
            } catch {
                processingStatus = "partial";
                processingError = "Mobile rendition unavailable.";
            }
        }
    }
    const videoKey = masterKey ?? buildGalleryKey(eventIdClean, "video", extForVideo(storedContentType));
    if (!videoKey) return NextResponse.json({ error: "Invalid event reference." }, { status: 400 });

    let url: string;
    try {
        url = await uploadObject(config, videoKey, stored, storedContentType);
    } catch {
        for (const orphan of [alternate, originalKey]) {
            if (orphan) await deleteObjectPermanent(config, orphan).catch(() => console.warn("Video rollback incomplete."));
        }
        return NextResponse.json({ error: "Upload to storage failed. Please try again." }, { status: 500 });
    }
    try {

        // Poster thumbnail from the SOURCE bytes (always works even when the
        // compression quality dropped the source's first frames).
        let thumbnailKey: string | undefined;
        try {
            const thumb = await generateVideoThumbnail(buf, sniffed.contentType);
            if (thumb) {
                const tk = buildGalleryKey(eventIdClean, `${baseName}-thumb`, thumb.ext);
                if (tk) {
                    await uploadObject(config, tk, thumb.data, thumb.contentType);
                    thumbnailKey = tk;
                }
            }
        } catch {
            console.warn("Video thumbnail generation failed (video stored).");
        }
        if (!thumbnailKey && processingStatus === "done") {
            processingStatus = "partial";
            processingError = processingError ?? "Thumbnail generation failed.";
        }

        await logServerActivity(ctx.uid, ctx.name, "Uploaded gallery media", { namespace: "gallery", contentType: storedContentType, key: videoKey });

        return NextResponse.json({
            url, key: videoKey, contentType: storedContentType,
            thumbnailKey, originalKey, processingStatus, ...(processingError ? { processingError } : {}),
            originalSize: buf.length, storedSize: stored.length,
        });
    } catch {
        console.error("Gallery video upload failed.");
        return NextResponse.json({ error: "Upload to storage failed. Please try again." }, { status: 500 });
    }
}

/** Falls back to ".mp4" so unknown-but-valid video containers still get a key. */
function extForVideo(contentType: string): string {
    switch (contentType) {
        case "video/mp4": return ".mp4";
        case "video/webm": return ".webm";
        default: return ".mp4";
    }
}

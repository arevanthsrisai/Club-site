import { galleryPhoto, mobileVideoKey } from "@/lib/mediaVariants";
import { NextResponse } from "next/server";
import { verifyAuthToken } from "@/lib/serverAuth";
import { getAdminContext, hasPermission, logServerActivity } from "@/lib/serverAuthz";
import { isGalleryObjectKey, validateLegacyRootKey } from "@/lib/storageValidation";
import { getStorageConfig, deleteObjectPermanent } from "@/lib/objectStorage";

/**
 * Deletes a gallery item's stored objects from Backblaze B2. Admin-only
 * server check (gallery.manage permission), and every key must match our
 * approved namespace so no other part of the bucket can be reached.
 *
 * Accepts { key } (the primary object) and also { thumbnailKey } /
 * { originalKey } so a video's poster frame and preserved original are cleaned
 * up in the same operation instead of leaking as orphaned objects.
 */
export async function POST(request: Request) {
    const auth = await verifyAuthToken(request);
    if (!auth) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });

    // Permission-checked admin authorization (fail closed).
    const ctx = await getAdminContext(request);
    if (!ctx || !ctx.isAdmin) return NextResponse.json({ error: "Only approved admins can delete gallery media." }, { status: 403 });
    if (!hasPermission(ctx, "gallery.manage")) {
        return NextResponse.json({ error: "Forbidden: requires the \"gallery.manage\" permission" }, { status: 403 });
    }

    const config = getStorageConfig();
    if (!config) return NextResponse.json({ error: "Gallery object storage is not configured on this server." }, { status: 503 });

    const body = await request.json().catch(() => null);
    const primary = typeof body?.key === "string" ? body.key : "";
    const extras: unknown[] = [body?.thumbnailKey, body?.originalKey].filter(k => k != null && k !== "");
    if (!isGalleryObjectKey(primary) && !validateLegacyRootKey(primary)) {
        return NextResponse.json({ error: "Invalid gallery key." }, { status: 400 });
    }
    const validKeys = new Set<string>([primary]);
    for (const variant of galleryPhoto(primary)?.variants ?? []) validKeys.add(variant.key);
    const mobile = mobileVideoKey(primary);
    if (mobile) validKeys.add(mobile);
    const eventFolder = primary.match(/^\/?gallery\/([\w-]+)\//)?.[1];
    for (const key of extras) {
        // Flat legacy items may have acquired an event-scoped poster during backfill.
        if (typeof key !== "string" || !(isGalleryObjectKey(key) || validateLegacyRootKey(key))
            || (eventFolder && !key.replace(/^\//, "").startsWith(`gallery/${eventFolder}/`))) {
            return NextResponse.json({ error: "Invalid gallery attachment key." }, { status: 400 });
        }
        validKeys.add(key);
    }

    try {
        const failures: string[] = [];
        for (const key of validKeys) {
            try {
                await deleteObjectPermanent(config, key);
            } catch (err) {
                // The primary delete failing is fatal to the request; extras
                // are collected so the response reports partial cleanup.
                if (key === primary) throw err;
                failures.push(key.split("/").pop() ?? key);
            }
        }
        await logServerActivity(ctx.uid, ctx.name, "Deleted gallery media", {
            count: validKeys.size,
            withExtras: extras.length > 0,
        });
        return NextResponse.json({ success: true, ...(failures.length ? { partialFailures: failures } : {}) });
    } catch {
        console.error("Gallery delete failed.");
        return NextResponse.json({ error: "Deletion from storage failed." }, { status: 500 });
    }
}

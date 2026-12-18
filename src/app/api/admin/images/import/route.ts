import { extractMediaKey } from "@/lib/storageValidation";
import { externalImageUrl } from "@/lib/mediaDelivery";
import { NextResponse } from "next/server";
import {
    getAdminContext,
    hasPermission,
    forbidden,
    logServerActivity,
    unauthorized,
} from "@/lib/serverAuthz";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import {
    filenameFromUrl,
    friendlyImageUrl,
} from "@/lib/imageStash";
import { validateKey } from "@/lib/objectStorage";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/images/import
 *
 * Indexes images that already exist on alumni profiles into the Image Stash
 * so admins can find and reuse them in one place.
 *
 * This is an additive index only:
 * - existing profile `photoURL` values are never rewritten;
 * - no bytes are copied or moved;
 * - duplicate source URLs are skipped, and re-running the import is safe.
 *
 * Where a photo already lives in our B2 bucket its key is recorded and the
 * friendly asset URL serves it directly. Firebase Storage / external images
 * are indexed as `provider: "external"` and their friendly URL redirects to
 * the original; deleting such an asset removes only the index entry.
 */
export async function POST(request: Request) {
    try {
        const ctx = await getAdminContext(request);
        if (!ctx) return unauthorized();
        if (!hasPermission(ctx, "gallery.manage")) {
            return forbidden("gallery.manage");
        }

        const db = getAdminFirestore();
        const [alumniSnap, existingSnap] = await Promise.all([
            db.collection("alumni").select("photoURL").limit(1000).get(),
            db.collection("image_assets").select("sourceUrl", "url").limit(2000).get(),
        ]);

        const alreadyIndexed = new Set<string>();
        for (const doc of existingSnap.docs) {
            const data = doc.data() as { sourceUrl?: unknown; url?: unknown };
            if (typeof data.sourceUrl === "string") alreadyIndexed.add(data.sourceUrl);
            if (typeof data.url === "string") alreadyIndexed.add(data.url);
        }

        const candidates = new Set<string>();
        for (const doc of alumniSnap.docs) {
            const data = doc.data() as { photoURL?: unknown };
            if (typeof data.photoURL !== "string") continue;
            const url = data.photoURL.trim();
            if (!url || url.startsWith("data:") || url.startsWith("blob:")) continue;
            if (alreadyIndexed.has(url)) continue;
            candidates.add(url);
        }

        const { FieldValue } = await import("firebase-admin/firestore");
        let imported = 0;
        let skipped = 0;

        for (const sourceUrl of candidates) {
            const key = extractMediaKey(sourceUrl, request.url);
            const b2Key = key && validateKey(key) ? key : null;
            if (!b2Key && !externalImageUrl(sourceUrl)) {
                skipped += 1;
                continue;
            }
            const id = crypto.randomUUID();
            try {
                await db.collection("image_assets").doc(id).set({
                    url: friendlyImageUrl(id),
                    key: b2Key,
                    externalUrl: b2Key ? null : sourceUrl,
                    provider: b2Key ? "b2" : "external",
                    source: "imported",
                    sourceUrl,
                    sourceCollection: "alumni",
                    filename: filenameFromUrl(sourceUrl),
                    contentType: "",
                    size: 0,
                    checksum: "",
                    revision: 1,
                    uploadedBy: ctx.uid,
                    uploadedByName: ctx.name,
                    createdAt: FieldValue.serverTimestamp(),
                    updatedAt: FieldValue.serverTimestamp(),
                });
                imported += 1;
            } catch {
                // A single bad record must not abort the whole index build.
                console.error("[image-stash] Could not index an imported image.");
                skipped += 1;
            }
        }

        await logServerActivity(ctx.uid, ctx.name, "IMPORT_IMAGE_ASSETS", {
            scanned: alumniSnap.size,
            imported,
            skipped,
        });

        return NextResponse.json({
            scanned: alumniSnap.size,
            imported,
            skipped,
            alreadyIndexed: alumniSnap.size - candidates.size,
        });
    } catch {
        console.error("[image-stash] Import failed.");
        return NextResponse.json({ error: "Import failed. Please try again." }, { status: 500 });
    }
}

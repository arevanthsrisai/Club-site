import { NextResponse } from "next/server";
import {
    authorizationError,
    getAdminAuthorization,
    forbidden,
    logServerActivity,
} from "@/lib/serverAuthz";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { IMAGE_STASH_NAMESPACE, isAssetId } from "@/lib/imageStash";
import { canDeleteFromStash } from "@/lib/imageStashServer";
import { describeReferences, findImageReferences } from "@/lib/imageReferences";
import { deleteObjectPermanent, getStorageConfig, validateKey } from "@/lib/objectStorage";

export const dynamic = "force-dynamic";

interface RouteContext {
    params: Promise<{ id: string }>;
}

/**
 * DELETE /api/admin/images/{id}
 *
 * Removes an asset from the stash and, when its bytes live in our B2 bucket,
 * deletes those bytes permanently (all versions). Assets referenced by an
 * alumni profile, team profile, event, resource or gallery item are refused
 * with the list of places that use them — never silently broken.
 *
 * Imported assets whose bytes live on another provider only have their index
 * entry removed; the original file is untouched (reported honestly).
 */
export async function DELETE(request: Request, context: RouteContext) {
    const auth = await getAdminAuthorization(request);
    if (!auth.context) return authorizationError(auth.failure);
    const ctx = auth.context;
    if (!canDeleteFromStash(ctx)) return forbidden("gallery.manage");

    const { id } = await context.params;
    if (!isAssetId(id)) {
        return NextResponse.json({ error: "Invalid image asset id." }, { status: 400 });
    }

    const db = getAdminFirestore();
    const ref = db.collection("image_assets").doc(id);
    const snap = await ref.get();
    if (!snap.exists || !snap.updateTime) {
        return NextResponse.json({ error: "Image not found." }, { status: 404 });
    }
    const asset = snap.data() as {
        key?: string | null;
        provider?: string;
        deleting?: boolean;
        replacement?: unknown;
    };
    if (asset.replacement) return NextResponse.json({ error: "Finish replacement cleanup before deleting this image." }, { status: 409 });

    // A B2 import can be owned by a different module; remove the index only.
    const ownedKey = asset.key?.startsWith(`${IMAGE_STASH_NAMESPACE}/`) ? asset.key : null;
    const references = await findImageReferences({ id, key: ownedKey });
    if (references.some(reference => reference.id === "unknown")) {
        return NextResponse.json({ error: "Image references could not be checked. No image was removed; try again shortly." }, { status: 503 });
    }
    if (references.length > 0) {
        return NextResponse.json(
            {
                error: `This image cannot be deleted — it is still in use. ${describeReferences(references)}`,
                code: "AssetInUse",
                references,
            },
            { status: 409 },
        );
    }

    const storageDeleted = Boolean(ownedKey);
    if (ownedKey && !validateKey(ownedKey)) return NextResponse.json({ error: "Stored object key failed validation." }, { status: 500 });
    const config = ownedKey ? getStorageConfig() : null;
    if (ownedKey && !config) return NextResponse.json({ error: "Image storage is not configured. No image was removed." }, { status: 503 });

    try {
        // Freeze the revision before deleting bytes; keep this record on failure for retry.
        const version = asset.deleting ? snap.updateTime : (await ref.update({ deleting: true }, { lastUpdateTime: snap.updateTime })).writeTime;
        if (ownedKey && config) await deleteObjectPermanent(config, ownedKey);
        await ref.delete({ lastUpdateTime: version });
    } catch (error) {
        if ([5, 9].includes(Number((error as { code?: unknown }).code))) {
            return NextResponse.json({ error: "The image changed during deletion. Refresh before retrying." }, { status: 409 });
        }
        console.error("[image-stash] Delete failed; check Firestore and B2 version listing/deletion permissions.");
        return NextResponse.json({ error: "Image deletion could not be completed. Try again or contact an operator if it persists." }, { status: 503 });
    }

    await logServerActivity(ctx.uid, ctx.name, "DELETE_IMAGE_ASSET", {
        assetId: id,
        storageDeleted,
        provider: asset.provider ?? "b2",
    });

    return NextResponse.json({
        ok: true,
        storageDeleted,
        message: storageDeleted
            ? "Image deleted from storage."
            : "Removed from the stash index. The original file was not deleted.",
    });
}

import { deliveryHeaders, externalImageUrl } from "@/lib/mediaDelivery";
import { canShareDelivery, DELIVERY_VARY, privateHeaders, PRIVATE_NO_STORE, PUBLIC_STASH } from "@/lib/cachePolicy";
import { isPublicStashImage } from "@/lib/publicMedia";
import { isRestrictedRecoveryKey } from "@/lib/storageValidation";
import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { isAssetId } from "@/lib/imageStash";
import { streamObject, getStorageConfig, validateKey } from "@/lib/objectStorage";

export const dynamic = "force-dynamic";

interface RouteContext {
    params: Promise<{ id: string }>;
}

/**
 * GET /api/images/{assetId}
 *
 * Stable, friendly delivery URL for every Image Stash asset. This is the URL
 * admins copy and the URL stored on alumni profiles, so replacing the bytes
 * behind an asset updates every reference automatically.
 *
 * - B2-backed assets are streamed from the private bucket; credentials stay
 *   server-side (same model as /api/gallery/media).
 * - Imported external assets (Firebase Storage, etc.) redirect to their
 *   original location so legacy images keep working untouched.
 *
 * Only published aliases may be shared, with a short TTL because the ID is stable.
 */
export async function GET(request: Request, context: RouteContext) {
    try {
        return await deliver(request, context);
    } catch {
        return Response.json({ error: "Image delivery unavailable." }, { status: 503, headers: privateHeaders });
    }
}

async function deliver(request: Request, context: RouteContext) {
    const fail = (error: string, status: number) => Response.json({ error }, { status, headers: privateHeaders });
    const { id } = await context.params;
    if (!isAssetId(id)) {
        return fail("Invalid image id.", 400);
    }

    const snap = await getAdminFirestore().collection("image_assets").doc(id).get();
    if (!snap.exists) {
        return fail("Image not found.", 404);
    }

    const asset = snap.data() as {
        key?: string | null;
        externalUrl?: string | null;
        contentType?: string;
    };

    if (asset.key) {
        if (!validateKey(asset.key)) {
            return fail("Stored object key failed validation.", 500);
        }
        if (isRestrictedRecoveryKey(asset.key)) return fail("Image not found.", 404);
        const config = getStorageConfig();
        if (!config) {
            return fail("Media storage is not configured.", 503);
        }
        const object = await streamObject(config, asset.key);
        if (!object) {
            return fail("Image not found.", 404);
        }
        const headers = deliveryHeaders(object.contentType ?? asset.contentType, id, true);
        if (object.contentRange !== undefined) {
            await object.body.cancel();
            return fail("Unexpected storage response.", 502);
        }
        const url = new URL(request.url);
        const cacheable = canShareDelivery(request) && !url.search && url.pathname === `/api/images/${id}` &&
            headers.get("Content-Disposition")?.startsWith("inline;") && !!object.contentLength &&
            await isPublicStashImage(id, asset.key);
        headers.set("Cache-Control", cacheable ? PUBLIC_STASH : PRIVATE_NO_STORE);
        headers.set("Vary", DELIVERY_VARY);
        if (object.contentLength !== undefined) headers.set("Content-Length", String(object.contentLength));
        return new Response(object.body, { status: 200, headers });
    }

    if (asset.externalUrl) {
        const target = externalImageUrl(asset.externalUrl);
        if (!target || (target.protocol !== "https:" && target.protocol !== "http:")) {
            return fail("Image location is invalid.", 500);
        }
        return new Response(null, {
            status: 307,
            headers: { ...privateHeaders, Location: target.href },
        });
    }

    return fail("Image not found.", 404);
}
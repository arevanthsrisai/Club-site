import { getAdminContext, hasPermission } from "@/lib/serverAuthz";
import { deliveryHeaders, resolveMediaRange } from "@/lib/mediaDelivery";
import { canShareDelivery, DELIVERY_VARY, privateHeaders, PRIVATE_NO_STORE, PUBLIC_MEDIA } from "@/lib/cachePolicy";
import { isPublicMedia } from "@/lib/publicMedia";
import { isRestrictedRecoveryKey } from "@/lib/storageValidation";
import { getStorageConfig, streamObject, headObject, validateKey } from "@/lib/objectStorage";

/**
 * Delivery path for media stored on the private Backblaze B2 bucket. The
 * bucket itself is never exposed; this route reads the object server-side and
 * streams it with correct content type / cache headers.
 *
 * A valid storage key preserves existing delivery access, not shared-cache
 * eligibility. Only a public Firestore reference can grant that eligibility.
 *
 * HTTP Range requests are supported so video/audio implementations can seek.
 */
export async function GET(request: Request) {
    const fail = (error: string, status: number) => Response.json({ error }, { status, headers: privateHeaders });
    const { search, searchParams } = new URL(request.url);
    const keys = searchParams.getAll("key");
    const key = keys[0];
    if (keys.length !== 1 || !validateKey(key)) return fail("Invalid object key.", 400);

    const recovery = isRestrictedRecoveryKey(key);
    if (recovery) {
        const ctx = await getAdminContext(request);
        if (!ctx?.isAdmin || !hasPermission(ctx, "gallery.manage")) {
            return new Response(null, { status: 403, headers: privateHeaders });
        }
    }
    const config = getStorageConfig();
    if (!config) {
        return fail("Media object storage is not configured on this server.", 503);
    }

    const range = request.headers.get("range");
    let selection = null;
    if (range !== null) {
        const head = await headObject(config, key);
        const size = head?.contentLength;
        if (size === undefined) return fail("Item not found.", 404);
        selection = resolveMediaRange(range, size);
        if (!selection) {
            return new Response(null, { status: 416, headers: { ...privateHeaders, "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" } });
        }
    }

    let object = await streamObject(config, key, selection?.request);
    // A provider without range support may still return a full 200.
    if (!object && selection) object = await streamObject(config, key);
    if (!object) return fail("Item not found.", 404);

    const headers = deliveryHeaders(object.contentType, key.split("/").pop() || "media");
    headers.set("Accept-Ranges", "bytes");
    const partial = object.contentRange !== undefined;
    if (partial ? !selection || object.contentRange !== selection.response || object.contentLength !== selection.length
        : selection && object.contentLength !== selection.size) {
        await object.body.cancel();
        return fail("Unexpected storage response.", 502);
    }
    if (partial && selection) headers.set("Content-Range", selection.response);
    if (object.contentLength !== undefined) headers.set("Content-Length", String(object.contentLength));
    headers.set("Vary", DELIVERY_VARY);
    const cacheable = !partial && !recovery && canShareDelivery(request) &&
        search === `?key=${encodeURIComponent(key)}` && headers.get("Content-Disposition")?.startsWith("inline;") &&
        !!object.contentLength && await isPublicMedia(key);
    headers.set("Cache-Control", cacheable ? PUBLIC_MEDIA : PRIVATE_NO_STORE);
    return new Response(object.body, { status: partial ? 206 : 200, headers });
}
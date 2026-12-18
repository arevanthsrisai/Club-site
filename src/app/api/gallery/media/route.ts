import { getAdminContext, hasPermission } from "@/lib/serverAuthz";
import { deliveryHeaders, resolveMediaRange } from "@/lib/mediaDelivery";
import { NextResponse } from "next/server";
import { getStorageConfig, streamObject, headObject, validateKey } from "@/lib/objectStorage";

/**
 * Delivery path for media stored on the private Backblaze B2 bucket. The
 * bucket itself is never exposed; this route reads the object server-side and
 * streams it with correct content type / cache headers.
 *
 * Key space is restricted to the approved upload namespaces (gallery/…,
 * profiles/…, team_profiles/…, event-images/…, event-covers/…, resources/…,
 * resource-thumbnails/…, avatars/…), so no traversal or cross-feature access is
 * possible. Every object key is uuid-unique, so unguessable-key delivery for
 * these public-image namespaces is safe and immutable cache headers are fine.
 *
 * HTTP Range requests are supported so video/audio implementations can seek.
 */
export async function GET(request: Request) {
    const config = getStorageConfig();
    if (!config) {
        return NextResponse.json(
            { error: "Media object storage is not configured on this server." },
            { status: 503 }
        );
    }

    const keys = new URL(request.url).searchParams.getAll("key");
    const key = keys[0];
    if (keys.length !== 1 || !validateKey(key)) {
        return NextResponse.json({ error: "Invalid object key." }, { status: 400 });
    }

    // Gallery documents are publicly readable. A recovery key is not authorization.
    const recovery = /^\/?gallery\/[\w-]+\/[0-9a-f-]{36}-private-original\.(mp4|webm)$/.test(key);
    if (recovery) {
        const ctx = await getAdminContext(request);
        if (!ctx?.isAdmin || !hasPermission(ctx, "gallery.manage")) {
            return new Response(null, { status: 403, headers: { "Cache-Control": "private, no-store" } });
        }
    }
    const range = request.headers.get("range");
    let selection = null;
    if (range !== null) {
        const head = await headObject(config, key);
        const size = head?.contentLength;
        if (size === undefined) return NextResponse.json({ error: "Item not found." }, { status: 404 });
        selection = resolveMediaRange(range, size);
        if (!selection) {
            return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" } });
        }
    }

    let object = await streamObject(config, key, selection?.request);
    // A provider without range support may still return a full 200.
    if (!object && selection) object = await streamObject(config, key);
    if (!object) return NextResponse.json({ error: "Item not found." }, { status: 404 });

    const headers = deliveryHeaders(object.contentType, key.split("/").pop() || "media");
    headers.set("Cache-Control", recovery ? "private, no-store" : "public, max-age=31536000, immutable");
    headers.set("Accept-Ranges", "bytes");
    const partial = object.contentRange !== undefined;
    if (partial ? !selection || object.contentRange !== selection.response || object.contentLength !== selection.length
        : selection && object.contentLength !== selection.size) {
        await object.body.cancel();
        return NextResponse.json({ error: "Unexpected storage response." }, { status: 502 });
    }
    if (partial && selection) headers.set("Content-Range", selection.response);
    if (object.contentLength !== undefined) headers.set("Content-Length", String(object.contentLength));
    return new Response(object.body, { status: partial ? 206 : 200, headers });
}

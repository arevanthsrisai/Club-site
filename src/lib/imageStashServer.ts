import { MediaUploadError, readMediaForm, sniffMediaUpload } from "@/lib/mediaUploadServer";
import { createHash } from "crypto";
import type { ServerAuthContext } from "@/lib/serverAuthz";
import { hasPermission } from "@/lib/serverAuthz";
import {
    extFor,
    losslesslyOptimize,
} from "@/lib/objectStorage";

/**
 * Server-only helpers shared by the Image Stash API routes.
 *
 * Uploads are validated the same way as every other media upload: real bytes
 * are sniffed, the browser MIME type is ignored, and only images are accepted
 * into the stash (which is an image library, not a general file dump).
 */

/** Content managers may add images to the stash so they can use them in their own forms. */
export const STASH_UPLOAD_PERMISSIONS = [
    "gallery.manage",
    "alumni.manage",
    "excore.manage",
    "team.manage",
    "resources.manage",
    "events.manage",
] as const;

export function canUploadToStash(ctx: ServerAuthContext | null): boolean {
    return STASH_UPLOAD_PERMISSIONS.some(permission => hasPermission(ctx, permission));
}

/** Deleting shared assets is restricted to media managers; CTO always qualifies. */
export function canDeleteFromStash(ctx: ServerAuthContext | null): boolean {
    return hasPermission(ctx, "gallery.manage");
}

export { MediaUploadError as ImageUploadError };

export interface ValidatedImageUpload {
    file: File;
    /** Original bytes, hashed for duplicate detection. */
    original: Buffer;
    /** Best bytes to store (losslessly shrunk when that helps). */
    optimized: { data: Buffer; contentType: string; ext: string };
    checksum: string;
}

/** Reads and validates the `file` field of a multipart request. */
export async function readImageUpload(request: Request): Promise<ValidatedImageUpload> {
    const { file } = await readMediaForm(request);
    const original = Buffer.from(await file.arrayBuffer());
    const sniffed = await sniffMediaUpload(original);
    if (!sniffed) {
        throw new MediaUploadError("Unsupported file content (jpg/png/gif/webp/avif only).", 400);
    }
    if (sniffed.type !== "image") {
        throw new MediaUploadError("The Image Stash accepts images only.", 400);
    }

    const optimized = await losslesslyOptimize(original, sniffed.contentType);
    if (!optimized.ext) {
        optimized.ext = extFor(sniffed.contentType);
    }
    const checksum = createHash("sha256").update(original).digest("hex");

    return { file, original, optimized, checksum };
}

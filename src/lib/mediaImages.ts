import sharp from "sharp";
import { buildGalleryKey, deleteObjectPermanent, uploadObject, type StorageConfig } from "@/lib/objectStorage";
import { galleryPhoto } from "@/lib/mediaVariants";

// Share slots across route bundles. Bound queued buffers as well as native work.
const globalState = globalThis as typeof globalThis & { __reluImageJobs?: number };
async function withImageSlot<T>(job: () => Promise<T>) {
    if ((globalState.__reluImageJobs ?? 0) >= 3) throw new Error("Image workers busy");
    globalState.__reluImageJobs = (globalState.__reluImageJobs ?? 0) + 1;
    try { return await job(); } finally { globalState.__reluImageJobs--; }
}

/** Sharp drops EXIF/XMP/ICC by default. Never fall back to unchecked source bytes. */
export function optimizeImage(bytes: Buffer, path: string) {
    return withImageSlot(async () => {
        const image = sharp(bytes, { limitInputPixels: 64 * 1024 * 1024, failOn: "error", animated: true });
        const metadata = await image.metadata();
        const animated = (metadata.pages ?? 1) > 1;
        const profile = ["profiles", "avatars", "team_profiles"].includes(path);
        const gallery = path === "gallery" && !animated;
        const max = profile ? 512 : path === "resource-thumbnails" ? 640 : animated ? 960 : gallery ? 2560 : 1920;
        if (!animated) image.autoOrient();
        image.resize(max, max, { fit: "inside", withoutEnlargement: true });
        const jpeg = gallery && !metadata.hasAlpha;
        const encoded = jpeg ? image.jpeg({ quality: 88, progressive: true })
            : image.webp({ quality: profile ? 80 : 84, effort: 3 });
        const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
        return { data, width: info.width, height: info.height, animated,
            ext: jpeg ? ".jpg" : ".webp", contentType: jpeg ? "image/jpeg" : "image/webp" };
    });
}

export async function publishPhoto(config: StorageConfig, eventId: string, bytes: Buffer) {
    const image = await optimizeImage(bytes, "gallery");
    const name = image.animated ? "animation" : `r1-${image.width}x${image.height}`;
    const key = buildGalleryKey(eventId, name, image.ext);
    if (!key) throw new Error("Invalid photo key");
    const variants = galleryPhoto(key)?.variants ?? [];
    // Resize the already oriented, bounded master, never the large source again.
    const { previews, blurDataURL } = await withImageSlot(async () => {
        const previews = [];
        for (const variant of variants) {
            const data = await sharp(image.data).resize(variant.width).webp({ quality: variant.width === 384 ? 76 : 82 }).toBuffer();
            previews.push({ ...variant, data });
        }
        const blur = await sharp(previews[0]?.data ?? image.data).resize(12, 12, { fit: "inside" }).webp({ quality: 35 }).toBuffer();
        return { previews, blurDataURL: `data:image/webp;base64,${blur.toString("base64")}` };
    });
    const uploaded: string[] = [];
    try {
        for (const preview of previews) {
            await uploadObject(config, preview.key, preview.data, "image/webp");
            uploaded.push(preview.key);
        }
        const url = await uploadObject(config, key, image.data, image.contentType);
        return { key, url, blurDataURL, storedSize: image.data.length, contentType: image.contentType };
    } catch (error) {
        for (const sibling of uploaded) {
            await deleteObjectPermanent(config, sibling).catch(() => console.warn("Gallery rollback incomplete."));
        }
        throw error;
    }
}

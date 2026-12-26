import { getAdminFirestore } from "@/lib/firebaseAdmin";
import { allowedOrigins } from "@/lib/origin";
import { friendlyImageUrl } from "@/lib/imageStash";
import { galleryPhoto, mediaUrl, mobileVideoKey } from "@/lib/mediaVariants";
import { isRestrictedRecoveryKey, validateKey } from "@/lib/storageValidation";

const LIMIT = 4;
const eventIdPattern = /^[\w-]{1,128}$/;

function urlCandidates(paths: string[]) {
    // Bound the in-query to Firestore's 30-value limit. Never use a caller-asserted host.
    const origins = [...new Set(["https://reluclub.com", ...allowedOrigins()])].slice(0, 8);
    return [...new Set([...paths, ...origins.flatMap(origin => paths.map(path => origin + path))])];
}

function shareableKey(key: string) {
    return validateKey(key) && !isRestrictedRecoveryKey(key) && !/^\/?(?:profiles|avatars|team_profiles)\//.test(key);
}

function publishedEvent(event: { publication?: unknown }) {
    // Legacy events without a publication flag are public on the existing site.
    // Scheduled events count only after promotion to the public collection.
    return event.publication === undefined || event.publication === "published";
}

type Lookup = [collection: string, field: string];
const eventImage: Lookup = ["events", "image"];
const resourceUrl: Lookup = ["resources", "url"];
const resourceThumbnail: Lookup = ["resources", "thumbnailUrl"];
const publicPeople: Lookup[] = [["alumni", "photoURL"], ["team_core", "photoURL"], ["team_mentors", "photoURL"]];

async function hasPublicReference(candidates: string[], targets: Lookup[]) {
    if (!targets.length) return false;
    const db = getAdminFirestore();
    const matches = await Promise.all(targets.map(async ([collection, field]) => {
        const q = db.collection(collection).where(field, "in", candidates);
        if (collection !== "events") return !(await q.select().limit(1).get()).empty;
        return (await q.select("publication").limit(LIMIT).get()).docs.some(doc => publishedEvent(doc.data()));
    }));
    return matches.some(Boolean);
}

async function publishedGallery(key: string) {
    const photoMaster = key.replace(/\.\d{1,4}\.webp$/, "");
    const videoMaster = key.replace(/\.360\.mp4$/, "");
    const master = galleryPhoto(photoMaster)?.variants.some(v => v.key === key) ? photoMaster :
        mobileVideoKey(videoMaster) === key ? videoMaster : key;
    const db = getAdminFirestore();
    const gallery = db.collection("gallery");
    const fieldMask = ["eventId", "storageKey", "type"];
    const lookups = [
        gallery.where("storageKey", "==", master).select(...fieldMask).limit(LIMIT).get(),
        gallery.where("src", "in", urlCandidates([mediaUrl(master), `/api/gallery/media?key=${master}`]))
            .select(...fieldMask).limit(LIMIT).get(),
    ];
    if (master === key && /\.(?:jpe?g|png|webp|avif)$/i.test(key)) {
        lookups.push(gallery.where("thumbnailKey", "==", key).select(...fieldMask).limit(LIMIT).get());
    }
    const [byKey, byUrl, posters] = await Promise.all(lookups);
    const rows = [
        ...byKey.docs.map(doc => doc.data()),
        ...byUrl.docs.map(doc => doc.data()).filter(row => row.storageKey == null || row.storageKey === master),
        ...(posters?.docs ?? []).map(doc => doc.data()).filter(row => row.type === "video" &&
            typeof row.storageKey === "string" && shareableKey(row.storageKey) && /^\/?gallery\//.test(row.storageKey)),
    ];
    // Deleting/unpublishing the event removes eligibility even when gallery rows remain.
    const ids = [...new Set(rows.map(row => row.eventId).filter((id): id is string =>
        typeof id === "string" && eventIdPattern.test(id)))];
    if (!ids.length) return false;
    const events = await db.getAll(...ids.map(id => db.collection("events").doc(id)), { fieldMask: ["publication"] });
    return events.some(doc => doc.exists && publishedEvent(doc.data()!));
}

export async function isPublicMedia(key: string): Promise<boolean> {
    if (!shareableKey(key)) return false;
    try {
        const namespace = key.replace(/^\//, "").split("/", 1)[0];
        if (namespace === "gallery") return await publishedGallery(key);
        const targets = namespace === "event-images" || namespace === "event-covers" ? [eventImage] :
            namespace === "resources" || namespace === "resource-thumbnails" ? [resourceUrl, resourceThumbnail] :
                namespace === "alumini" ? publicPeople : [];
        return await hasPublicReference([key, ...urlCandidates([mediaUrl(key), `/api/gallery/media?key=${key}`])], targets);
    } catch {
        // A failed proof must not break existing URLs or make them public.
        return false;
    }
}

export async function isPublicStashImage(id: string, key: string): Promise<boolean> {
    if (!shareableKey(key)) return false;
    try {
        // Match the stable alias itself so a referenced image stays public after a
        // replacement, without publishing unused aliases or their raw B2 URLs.
        return await hasPublicReference(urlCandidates([friendlyImageUrl(id)]),
            [eventImage, resourceUrl, resourceThumbnail, ...publicPeople]);
    } catch {
        return false;
    }
}

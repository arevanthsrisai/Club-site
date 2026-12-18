/** Versioned, server-generated gallery families. Never infer siblings for legacy keys. */
const family = /^gallery\/[\w-]{1,64}\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}-/;

export function galleryPhoto(key: string) {
    const match = key.replace(family, "").match(/^r1-(\d{1,4})x(\d{1,4})\.(jpg|webp)$/);
    if (!family.test(key) || !match) return null;
    const width = Number(match[1]), height = Number(match[2]);
    if (!width || !height || width > 2560 || height > 2560) return null;
    const widths = width > 384 ? [384] : [];
    if (width > 512) widths.push(Math.min(width, 960));
    const variants = widths.map(w => ({
        width: w, key: `${key}.${w}.webp`,
    }));
    return { width, height, variants };
}

export function mobileVideoKey(key: string) {
    return family.test(key) && key.replace(family, "") === "v1.mp4" ? `${key}.360.mp4` : null;
}

export const mediaUrl = (key: string) => `/api/gallery/media?key=${encodeURIComponent(key)}`;

export function localMediaKey(src: string) {
    if (!src.startsWith("/api/gallery/media?key=")) return "";
    const key = new URLSearchParams(src.split("?")[1]).get("key") || "";
    return mediaUrl(key) === src ? key : "";
}

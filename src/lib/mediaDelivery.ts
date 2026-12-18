import { extFor } from "@/lib/objectStorage";

/** Resolve exactly one byte range before forwarding it to B2. */
export function resolveMediaRange(value: string, size: number) {
    const parts = /^bytes=(\d*)-(\d*)$/i.exec(value);
    if (!parts || !Number.isSafeInteger(size) || size <= 0) return null;
    const first = Number(parts[1]);
    const last = Number(parts[2]);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return null;
    const start = parts[1] ? first : Math.max(0, size - last);
    const end = parts[1] && parts[2] ? Math.min(last, size - 1) : size - 1;
    if (start > end) return null;
    return { request: `bytes=${start}-${end}`, response: `bytes ${start}-${end}/${size}`, length: end - start + 1, size };
}

/** Never render arbitrary object metadata as an active same-origin document. */
export function deliveryHeaders(contentType: string | undefined, filename: string, imageOnly = false): Headers {
    const type = contentType?.split(";", 1)[0].trim().toLowerCase() ?? "";
    const inline = extFor(type) !== "" && (!imageOnly || type.startsWith("image/"));
    return new Headers({
        "Content-Type": inline ? type : "application/octet-stream",
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename.replace(/[^\w.-]/g, "_")}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'",
    });
}

/** Legacy external images are redirected, never fetched by the application. */
export function externalImageUrl(value: unknown): URL | null {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return null;
    try {
        const url = new URL(value);
        return url.username || url.password ? null : url;
    } catch {
        return null;
    }
}

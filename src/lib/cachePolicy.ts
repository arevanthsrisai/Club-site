export const PRIVATE_NO_STORE = "private, no-store";
export const PUBLIC_MEDIA = "public, max-age=300, s-maxage=3600";
export const PUBLIC_STASH = "public, max-age=60, s-maxage=300";
export const PUBLIC_AVATARS = "public, max-age=3600, s-maxage=86400";
export const privateHeaders = { "Cache-Control": PRIVATE_NO_STORE };

// Firebase Hosting and browsers must not reuse a full anonymous response for a
// credentialed or range request. Cloudflare rules explicitly bypass these.
export const DELIVERY_VARY = "Cookie, Authorization, Range";
export function canShareDelivery(request: Request): boolean {
    return (request.method === "GET" || request.method === "HEAD") &&
        !request.headers.get("cookie")?.includes("__session=") &&
        !request.headers.has("authorization") && !request.headers.has("range");
}

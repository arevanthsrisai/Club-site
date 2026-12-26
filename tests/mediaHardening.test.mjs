// Offline unit tests: only the real local modules under test may touch the storage seam.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { validateKey, validateLegacyRootKey } from "../src/lib/storageValidation.ts";

const storageUrl = new URL("../src/lib/objectStorage.ts", import.meta.url).href;
const mocks = new Map([
    ["next/server", `export class NextResponse extends Response {
        static redirect(url, init) { return new Response(null, {...init, headers: {...init.headers, Location: String(url)}}); }
    }`],
    ["@aws-sdk/client-s3", `
        class Command { constructor(input) { this.input = input; } }
        export class PutObjectCommand extends Command {}
        export class DeleteObjectCommand extends Command {}
        export class GetObjectCommand extends Command {}
        export class HeadObjectCommand extends Command {}
        export class ListObjectVersionsCommand extends Command {}
        export class S3Client { send(cmd) { return globalThis.mediaTest.send(cmd); } }
    `],
    ["@/lib/objectStorage", `
        export * from "${storageUrl}";
        export const getStorageConfig = () => ({bucketName: 'offline', endpoint: 'https://s3.test.backblazeb2.com'});
    `],
    ["@/lib/serverAuth", "export const verifyAuthToken = async () => globalThis.mediaTest.ctx;"],
    ["@/lib/serverAuthz", `
        export const getAdminContext = async () => globalThis.mediaTest.ctx;
        export const getAdminAuthorization = async () => globalThis.mediaTest.authorization ?? {context: globalThis.mediaTest.ctx};
        export const authorizationError = failure => Response.json({code: failure === 'recent-sign-in' ? 'RecentSignInRequired' : 'Unauthorized'}, {status:401});
        export const hasPermission = (ctx, p) => Boolean(ctx?.isAdmin && ctx.permissions.includes(p));
        export const unauthorized = () => new Response(null, {status: 401});
        export const forbidden = () => new Response(null, {status: 403});
        export const logServerActivity = async () => {};
    `],
]);
registerHooks({
    resolve(name, context, next) {
        if (mocks.has(name)) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(mocks.get(name))}` };
        if (name.startsWith("@/lib/")) return next(new URL(`../src/${name.slice(2)}.ts`, import.meta.url).href, context);
        return next(name, context);
    },
});
const storage = await import(storageUrl);
const key = "gallery/event-1/photo.jpg";
const legacy = "12345678-1234-1234-1234-123456789abc-photo.jpg";
const calls = [];
const offline = globalThis.mediaTest = {};
test.beforeEach(() => {
    calls.length = 0;
    delete offline.videoResult;
    delete offline.authorization;
    delete offline.references;
    delete offline.replacementRef;
    delete offline.sharedKey;
    delete offline.publicRows;
    offline.stashOps = [];
    offline.ctx = {uid: "member-1",  isAdmin: true, permissions: ["gallery.manage"] };
    offline.send = async cmd => { calls.push(cmd.input); return {}; };
});

test("object keys reject dot segments, coercion and oversized paths without changing legacy keys", () => {
    for (const invalid of ["gallery/.", "gallery/event/..", [key], null, `profiles/${"a".repeat(1024)}`, legacy]) {
        assert.equal(validateKey(invalid), false, String(invalid));
    }
    assert.equal(storage.validateGalleryKey("gallery/event/.."), false);
    assert.equal(validateKey(`/${key}`), true);
    assert.equal(validateKey("profiles/u/file.v1.png"), true);
    assert.equal(validateLegacyRootKey(legacy), true);
    assert.equal(validateLegacyRootKey([legacy]), false);
    assert.equal(storage.buildGalleryKey("event", "photo", "/.."), null);
});

const { POST: galleryDelete } = await import("../src/app/api/gallery/delete/route.ts");
const { POST: adminDelete } = await import("../src/app/api/admin/delete-b2/route.ts");
function json(body) {
    return new Request("https://club.test/api/", { method: "POST", body: JSON.stringify(body) });
}

test("gallery deletes validate every key before storage and deduplicate the group", async () => {
    for (const body of [
        { key: "profiles/photo.jpg" }, { key: "-".repeat(37) + "photo.jpg" },
        { key, originalKey: "image-stash/photo.jpg" }, { key, thumbnailKey: "gallery/other/photo.jpg" },
        { key, originalKey: [key] },
    ]) assert.equal((await galleryDelete(json(body))).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await galleryDelete(json({ key, thumbnailKey: key, originalKey: "gallery/event-1/original.jpg" }))).status, 200);
    assert.equal((await galleryDelete(json({ key: legacy }))).status, 200);
    assert.deepEqual(calls.map(c => c.Prefix), ["gallery/event-1/original.jpg", key, legacy]);
});

test("resource managers cannot erase other namespaces or legacy root keys", async () => {
    offline.ctx.permissions = ["resources.manage"];
    for (const value of [key, legacy, "/profiles/test.jpg"]) {
        assert.equal((await adminDelete(json({key: value}))).status, 403);
    }
    assert.equal(calls.length, 0);
    assert.equal((await adminDelete(json({url: "/api/gallery/media?key=resources%2Fpdfs%2Fdoc.pdf"}))).status, 200);
    assert.equal(calls[0].Prefix, "resources/pdfs/doc.pdf");
});

test("only use canonical delivery URLs for cleanup; stash deletes require reference checks", async () => {
    for (const url of [`https://other.test/api/gallery/media?key=${key}`, `/other?key=${key}`, `/api/gallery/media?key=${key}&key=${legacy}`]) {
        assert.equal((await adminDelete(json({url}))).status, 400);
    }
    assert.equal((await adminDelete(json({key: "/image-stash/photo.jpg"}))).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await adminDelete(json({url: `https://club.test/api/gallery/media?key=${key}`}))).status, 200);
    assert.equal(calls[0].Prefix, key);
});

test("permanent cleanup lists all versions and markers, never touching siblings or issuing a plain delete", async () => {
    const pages = [
        { Versions: [{Key: key, VersionId: "a"}, {Key: key + "2", VersionId: "x"}], IsTruncated: true, NextKeyMarker: key, NextVersionIdMarker: "a" },
        { DeleteMarkers: [{Key: key, VersionId: "b"}], Versions: [{Key: key, VersionId: "c"}] },
    ];
    offline.send = async cmd => { calls.push(cmd.input); return pages.shift() ?? {}; };
    await storage.deleteObjectPermanent({}, key);
    assert.equal(calls[1].VersionIdMarker, "a");
    assert.deepEqual(calls.slice(2).map(c => [c.Key, c.VersionId]), [[key, "a"], [key, "c"], [key, "b"]]);
});

test("storage fails closed on invalid keys or incomplete version listings before removing anything", async () => {
    await assert.rejects(storage.deleteObjectPermanent({}, "gallery/.."));
    assert.equal(calls.length, 0);
    offline.send = async cmd => { calls.push(cmd.input); return calls.length === 1 ? {IsTruncated: true} : {}; };
    await assert.rejects(storage.deleteObjectPermanent({}, key));
    assert.equal(calls.length, 1);
    offline.send = async () => ({Versions: [{Key: key}]});
    await assert.rejects(storage.deleteObjectPermanent({}, key));
});

const mediaRequest = range => new Request(`https://club.test/api/gallery/media?key=${key}`, {
    headers: range === undefined ? {} : {range},
});
function stored(bytes, type, contentRange) {
    return {
        Body: {
            transformToWebStream: () => new Response(bytes).body,
            transformToByteArray: async () => Buffer.from(bytes),
        },
        ContentLength: bytes.length, ContentType: type, ContentRange: contentRange,
    };
}

test("delivery resolves suffix, open and clamped byte ranges and returns the real offsets", async () => {
    for (const range of ["bytes=6-", "bytes=-4", "bytes=6-99", "bytes=6-9"]) {
        offline.send = async cmd => {
            if (cmd.constructor.name === "HeadObjectCommand") return {ContentLength: 10};
            calls.push(cmd.input.Range);
            return stored("6789", "video/mp4", "bytes 6-9/10");
        };
        const res = await serve(mediaRequest(range));
        assert.equal(res.status, 206);
        assert.equal(res.headers.get("Content-Range"), "bytes 6-9/10");
        assert.equal(res.headers.get("Content-Length"), "4");
        assert.equal(await res.text(), "6789");
        assert.equal(calls.pop(), "bytes=6-9");
    }
});

test("invalid and unsatisfiable ranges never trigger a download", async () => {
    offline.send = async cmd => { calls.push(cmd.constructor.name); return {ContentLength: 10}; };
    for (const range of ["bytes=-0", "bytes=6-1", "bytes=10-", "bytes=1-2,4-5", "bytes=-", "bytes=99999999999999999-", "units=1-2"]) {
        const res = await serve(mediaRequest(range));
        assert.equal(res.status, 416);
        assert.equal(res.headers.get("Content-Range"), "bytes */10");
    }
    assert.ok(calls.every(c => c === "HeadObjectCommand"));
});

test("ignored ranges are full 200s; conflicting storage range metadata is never relabeled", async () => {
    offline.send = async () => stored("0123456789", "video/mp4");
    assert.equal((await serve(mediaRequest("bytes=6-"))).status, 200);
    offline.send = async cmd => cmd.input.Range ? stored("0123", "video/mp4", "bytes 0-3/10") : {ContentLength: 10};
    assert.equal((await serve(mediaRequest("bytes=6-"))).status, 502);
});

test("delivery streams allowed types, forcing untrusted metadata to a sandboxed attachment", async () => {
    for (const type of ["text/html", "image/svg+xml", "image/jpeg, text/html", "constructor", "image/png"]) {
        offline.send = async () => stored("data", type);
        const res = await serve(mediaRequest());
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("content-type"), type === "image/png" ? type : "application/octet-stream");
        assert.match(res.headers.get("content-disposition"), type === "image/png" ? /^inline/ : /^attachment/);
        assert.match(res.headers.get("content-security-policy"), /sandbox/);
        assert.equal(res.headers.get("x-content-type-options"), "nosniff");
        assert.equal(await res.text(), "data");
    }
});

mocks.set("@/lib/videoThumbnail", "export const generateVideoThumbnail = async () => null;");
mocks.set("@/lib/videoCompress", `
    export const checkFfmpeg = () => {};
    export const compressVideo = async () => globalThis.mediaTest.videoResult ?? {data: null, error: 'internal details'};
`);
mocks.set("@/lib/firebaseAdmin", `
    function publicDb(rows) {
        const snap = data => ({exists: !!data, data: () => data});
        return {
            getAll: async (...refs) => refs.slice(0, -1).map(ref => snap(rows.events?.[ref.id])),
            collection: name => ({
                doc: id => ({id, get: async () => snap(rows[name]?.[id])}),
                where(field, op, values) {
                    return {
                        select() { return this; },
                        limit(n) { this.n = n; return this; },
                        async get() {
                            if (!this.n) throw new Error('Unbounded cache lookup');
                            const docs = Object.values(rows[name] ?? {}).filter(row =>
                                op === 'in' ? values.includes(row[field]) : row[field] === values).slice(0, this.n).map(snap);
                            return {docs, empty: !docs.length};
                        },
                    };
                },
            }),
        };
    }
    export const getAdminFirestore = () => globalThis.mediaTest.publicRows ? publicDb(globalThis.mediaTest.publicRows) : ({collection: () => ({
        doc: () => globalThis.mediaTest.replacementRef ?? ({
            get: async () => ({exists: true, updateTime: 'fixture-revision', data: () => globalThis.mediaTest.asset}),
            update: async (data, precondition) => { globalThis.mediaTest.stashOps.push(['update', data, precondition]); return {writeTime: 'deleting-revision'}; },
            delete: async precondition => { globalThis.mediaTest.stashOps.push(['delete', precondition]); },
        }),
        where() { return this; }, limit() { return this; },
        get: async () => ({docs: [{id: 'row', data: () => globalThis.mediaTest.asset, get: field => globalThis.mediaTest.asset?.[field]}]}),
    })});
`);
mocks.set("@/lib/imageReferences", `
    export const findImageReferences = async () => globalThis.mediaTest.references ?? [];
    export const hasRawImageReference = async key => globalThis.mediaTest.sharedKey === key;
    export const describeReferences = () => 'This image has a reference.';
`);
const { GET: serve } = await import("../src/app/api/gallery/media/route.ts");
const { POST: upload } = await import("../src/app/api/media/upload/route.ts");
const { POST: galleryUpload } = await import("../src/app/api/gallery/upload/route.ts");
const { POST: stashUpload } = await import("../src/app/api/admin/images/route.ts");
const { GET: image } = await import("../src/app/api/images/[id]/route.ts");
const sharp = (await import("sharp")).default;
const pixel = sharp({create: {width: 2, height: 2, channels: 3, background: "white"}});
const png = await pixel.png().toBuffer();
const pdf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
function form(bytes, path, duplicate = false) {
    const body = new FormData();
    body.append("file", new File([bytes], "my photo.html", {type: "text/html"}));
    if (duplicate) body.append("file", new File([png], "second.png"));
    if (path) body.append(path === "event-1" ? "eventId" : "path", path);
    return new Request("https://club.test/api/", {method: "POST", body});
}

test("personal images use the authenticated UID; media permissions stay scoped", async () => {
    offline.ctx = {uid:"owner-1",isAdmin:true,permissions:[]};
    const saved = await upload(form(png, "profiles"));
    assert.equal(saved.status, 200);
    assert.match((await saved.json()).key, /^profiles\/owner-1\//);
    assert.equal((await upload(form(png, "gallery"))).status,403);
    offline.ctx.permissions = ["resources.manage"];
    assert.equal((await upload(form(png,"resources/images"))).status,200);
    assert.equal((await upload(form(png,"gallery"))).status,403);
    offline.ctx = {uid:"member-1",isAdmin:false,scope:"onboarding",role:"pending",permissions:[]};
    assert.equal((await upload(form(png,"team_profiles"))).status,403);
});

test("authorization runs before reading multipart bytes", async () => {
    offline.ctx = null;
    for (const route of [upload, galleryUpload, stashUpload]) {
        const req = form(png);
        assert.equal((await route(req)).status, 401);
        assert.equal(req.bodyUsed, false);
    }
    assert.equal(calls.length, 0);
});

test("all upload routes reject oversized declared and streamed bodies before multipart parsing", async () => {
    for (const route of [upload, galleryUpload, stashUpload]) {
        const req = form(png, "profiles");
        req.headers.set("content-length", "50000000");
        assert.equal((await route(req)).status, 413);
        assert.equal(req.bodyUsed, false);
    }
    const chunk = new Uint8Array(1024 * 1024);
    let count = 0;
    const body = new ReadableStream({ pull(controller) {
        if (++count > 30) controller.close(); else controller.enqueue(chunk);
    }});
    const req = new Request("https://club.test/api/", {method: "POST", duplex: "half", body,
        headers: {"content-type": "multipart/form-data; boundary=test", "content-length": "12"}});
    assert.equal((await upload(req)).status, 413);
    assert.ok(count < 30);
    assert.equal(calls.length, 0);
});

test("malformed forms and duplicate file fields fail without writing", async () => {
    assert.equal((await upload(json({}))).status, 400);
    for (const route of [upload, galleryUpload, stashUpload]) {
        assert.equal((await route(form(png, route === galleryUpload ? "event-1" : undefined, true))).status, 400);
    }
    assert.equal(calls.length, 0);
});

test("invalid content cannot pass using only a magic prefix", async () => {
    for (const bytes of [png.subarray(0, 8), Buffer.from("GIF89a"), Buffer.from("%PDF"), Buffer.from("....ftypisom"), Buffer.from([26,69,223,163])]) {
        assert.equal((await galleryUpload(form(bytes, "event-1"))).status, 400);
    }
    assert.equal((await stashUpload(form(png.subarray(0, 8)))).status, 400);
    assert.equal(calls.length, 0);
});

test("Ex-Core uploads stay restricted to real profile images", async () => {
    offline.ctx = {uid: "member-1", isExCore: true, isAdmin: false, permissions: []};
    assert.equal((await upload(form(png, "event-images"))).status, 403);
    assert.equal((await upload(form(pdf, "profiles"))).status, 400);
    assert.equal((await upload(form(png, "avatars"))).status, 200);
    assert.equal(calls.length, 1);
    assert.match(calls[0].Key, /^avatars\/member-1\/[\w-]+\.(png|webp)$/);
});

test("resource form paths accept the intended type, gallery identifies real AVIF as an image", async () => {
    assert.equal((await upload(form(pdf, "resources/pdfs"))).status, 200);
    assert.equal((await upload(form(png, "resources/images"))).status, 200);
    assert.equal((await upload(form(pdf, "resources/images"))).status, 400);
    const avif = await pixel.avif().toBuffer();
    const res = await galleryUpload(form(avif, "event-1"));
    assert.equal(res.status, 200);
    assert.match((await res.json()).contentType, /^image\//);
    assert.equal(calls.length, 3);
});

test("storage failures are not returned to the uploader", async () => {
    offline.send = async () => { throw new Error("internal details"); };
    const res = await upload(form(png, "profiles"));
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /internal details/);
});

test("friendly URLs preserve short-lived images and external redirects but reject credentials", async () => {
    const ctx = {params: Promise.resolve({id: "asset-123"})};
    offline.asset = {key};
    offline.send = async () => stored("bytes", "text/html");
    const res = await image(mediaRequest(), ctx);
    assert.match(res.headers.get("content-disposition"), /^attachment/);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    offline.asset = {externalUrl: "https://cdn.test/image.jpg"};
    assert.equal((await image(mediaRequest(), ctx)).status, 307);
    offline.asset = {externalUrl: "https://user@cdn.test/image.jpg"};
    assert.equal((await image(mediaRequest(), ctx)).status, 500);
});

const cacheOf = res => res.headers.get("cache-control");
const noStore = "private, no-store";
const publicMedia = "public, max-age=300, s-maxage=3600";
const media = (key, headers, suffix = "") => new Request(
    `https://club.test/api/gallery/media?key=${encodeURIComponent(key)}${suffix}`, {headers});

test("public cache requires a current indexed publication reference, not an upload prefix", async () => {
    const eventImage = "event-covers/banner.webp";
    const resource = "resources/pdfs/guide.pdf";
    const personal = "profiles/uid/image.webp";
    offline.publicRows = {
        events: {live: {image: `/api/gallery/media?key=${encodeURIComponent(eventImage)}`, publication: "published"}},
        event_drafts: {draft: {image: "event-covers/unpublished.webp"}},
        resources: {guide: {url: resource}},
        alumni: {one: {photoURL: personal}},
    };
    offline.send = async () => stored("data", "image/webp");
    assert.equal(cacheOf(await serve(media(eventImage))), publicMedia);
    assert.equal(cacheOf(await serve(media(resource))), publicMedia);
    assert.equal(cacheOf(await serve(media(personal))), noStore);
    assert.equal(cacheOf(await serve(media("event-covers/unpublished.webp"))), noStore);
    for (const headers of [{authorization: "Bearer fake"}, {cookie: "other=x; __session=fake"}, {range: "bytes=0-1"}]) {
        assert.equal(cacheOf(await serve(media(eventImage, headers))), noStore);
    }
    assert.equal(cacheOf(await serve(media(eventImage, {}, "&x=1"))), noStore);
    assert.equal(cacheOf(await serve(media(eventImage, {}, "&key=duplicate"))), noStore);
    assert.match((await serve(media(eventImage))).headers.get("vary"), /Cookie, Authorization, Range/i);
    offline.publicRows.events.live.publication = "archived";
    assert.equal(cacheOf(await serve(media(eventImage))), noStore);
    offline.send = async () => { throw new Error("missing"); };
    const missing = await serve(media(eventImage));
    assert.equal(missing.status, 404);
    assert.equal(cacheOf(missing), noStore);
});

test("gallery renditions follow the public master and gallery thumbnails follow a published video", async () => {
    const family = "gallery/event-1/12345678-1234-1234-1234-123456789abc-";
    const photo = family + "r1-1200x800.jpg";
    const video = family + "v1.mp4";
    const thumbnail = family + "thumbnail.webp";
    offline.publicRows = {
        events: {"event-1": {}},
        gallery: {
            p: {eventId: "event-1", storageKey: photo},
            v: {eventId: "event-1", storageKey: video, thumbnailKey: thumbnail, type: "video"},
        },
    };
    offline.send = async cmd => cmd.input.Range ? stored("da", "video/mp4", "bytes 0-1/4") : stored("data", "image/webp");
    for (const key of [photo, photo + ".384.webp", photo + ".960.webp", video + ".360.mp4", thumbnail]) {
        assert.equal(cacheOf(await serve(media(key))), publicMedia, key);
    }
    assert.equal(cacheOf(await serve(media(photo + ".512.webp"))), noStore);
    const partial = await serve(media(video, {range: "bytes=0-1"}));
    assert.equal(partial.status, 206);
    assert.equal(cacheOf(partial), noStore);
    delete offline.publicRows.events["event-1"];
    assert.equal(cacheOf(await serve(media(photo + ".384.webp"))), noStore);
});

test("only a published stash alias gets the replaceable TTL; recovery aliases never read B2", async () => {
    const url = "/api/images/asset-123";
    const ctx = {params: Promise.resolve({id: "asset-123"})};
    const alias = headers => image(new Request(`https://club.test${url}`, {headers}), ctx);
    const original = "image-stash/original.webp";
    const replacement = "image-stash/new.webp";
    const record = {key: original};
    offline.publicRows = { image_assets: {"asset-123": record}, alumni: {} };
    offline.send = async cmd => stored(cmd.input.Key, "image/webp");
    assert.equal(cacheOf(await alias()), noStore);
    offline.publicRows.alumni.one = {photoURL: url};
    for (const key of [original, replacement]) {
        record.key = key;
        const res = await alias();
        assert.equal(cacheOf(res), "public, max-age=60, s-maxage=300");
        assert.equal(await res.text(), key);
    }
    assert.equal(cacheOf(await alias({cookie: "__session=fake"})), noStore);
    record.key = "profiles/uid/image.webp";
    assert.equal(cacheOf(await alias()), noStore);
    record.key = "/gallery/event-1/12345678-1234-1234-1234-123456789abc-private-original.mp4";
    calls.length = 0;
    const blocked = await alias();
    assert.equal(blocked.status, 404);
    assert.equal(cacheOf(blocked), noStore);
    assert.equal(calls.length, 0);
    record.key = null;
    record.externalUrl = "https://cdn.test/photo.png";
    const redirect = await alias();
    assert.equal(redirect.status, 307);
    assert.equal(cacheOf(redirect), noStore);
});

const { POST: backfill } = await import("../src/app/api/gallery/backfill-thumbnails/route.ts");
const { POST: importImages } = await import("../src/app/api/admin/images/import/route.ts");
const { POST: replaceImage, PATCH: retryReplacement } = await import("../src/app/api/admin/images/[id]/replace/route.ts");
const { DELETE: deleteStash } = await import("../src/app/api/admin/images/[id]/route.ts");

test("stash deletion challenges stale authentication and protects referenced images", async () => {
    const request = new Request('https://club.test/api/admin/images/asset-123', {method:'DELETE'});
    const route = {params:Promise.resolve({id:'asset-123'})};
    offline.authorization = {context:null, failure:'recent-sign-in'};
    assert.equal((await (await deleteStash(request, route)).json()).code, 'RecentSignInRequired');
    delete offline.authorization;
    offline.asset = {key:'image-stash/example.png'};
    offline.references = [{id:'draft', collection:'event_drafts'}];
    assert.equal((await deleteStash(request, route)).status, 409);
    assert.deepEqual(offline.stashOps, []);
    assert.deepEqual(calls, []);
});

test("stash deletion keeps metadata on failed B2 cleanup and retries the same revision", async () => {
    const request = new Request('https://club.test/api/admin/images/asset-123', {method:'DELETE'});
    const route = {params:Promise.resolve({id:'asset-123'})};
    offline.asset = {key:'image-stash/example.png'};
    offline.send = async () => { throw new Error('provider offline'); };
    assert.equal((await deleteStash(request, route)).status, 503);
    assert.deepEqual(offline.stashOps, [['update', {deleting:true}, {lastUpdateTime:'fixture-revision'}]]);
    offline.asset.deleting = true;
    offline.send = async cmd => { calls.push(cmd.input); return cmd.input.Prefix ? {Versions:[{Key:offline.asset.key, VersionId:'1'}]} : {}; };
    const result = await deleteStash(request, route);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).storageDeleted, true);
    assert.deepEqual(calls.map(call => [call.Prefix, call.VersionId]), [[offline.asset.key, undefined], [undefined, '1']]);
    assert.deepEqual(offline.stashOps.at(-1), ['delete', {lastUpdateTime:'fixture-revision'}]);
});

test("storage validates B2 regional origins and guards non-route upload calls", async () => {
    await assert.rejects(storage.uploadObject({}, "gallery/..", png, "image/png"));
    await assert.rejects(storage.uploadObject({}, key, png, "text/html"));
    assert.equal(calls.length, 0);
    const region = "us-west-004";
    const endpoint = `https://s3.${region}.backblazeb2.com`;
    assert.ok(storage.isB2Endpoint(endpoint, region));
    for (const bad of ["https://example.test", `${endpoint}.example.test`, `${endpoint}/path`, `${endpoint}?query`]) {
        assert.equal(storage.isB2Endpoint(bad, region), false);
    }
    assert.equal(storage.isB2Endpoint(endpoint, "eu-central-003"), false);
});

test("backfill never hands arbitrary stored keys to the video pipeline", async () => {
    offline.asset = {storageKey: "profiles/file.mp4", eventId: "event-1"};
    const result = await backfill(json({}));
    assert.equal((await result.json()).failed, 1);
    assert.equal(calls.length, 0);
});

test("image import relies on effective permissions, not a stale CTO flag", async () => {
    offline.ctx = {uid: "member-1", isAdmin: false, isExCore: true, isCTO: true, permissions: []};
    assert.equal((await importImages(json({}))).status, 403);
});

test("stash replacement never discloses internal provider errors", async () => {
    replacementFixture();
    offline.send = async () => { throw new Error("internal details"); };
    const res = await replaceImage(form(png), {params: Promise.resolve({id: "asset-123"})});
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, 'ReplacementCleanupPending');
    assert.doesNotMatch(body.error, /internal details/);
});

const { FieldValue } = await import('firebase-admin/firestore');
const oldPrefix = 'image-stash/550e8400-e29b-41d4-a716-446655440000-';
const oldImage = oldPrefix + 'photo.png';
const oldVariant = oldPrefix + 'photo-thumb.webp';
const replaceContext = () => ({params:Promise.resolve({id:'asset-123'})});
const replace = (bytes = png) => replaceImage(form(bytes), replaceContext());
const retry = () => retryReplacement(new Request('https://club.test/api/admin/images/asset-123/replace', {method:'PATCH'}), replaceContext());

function replacementFixture(fields = {}) {
    let revision = 0;
    const asset = {key:oldImage, url:'/api/images/asset-123', thumbnailKey:oldVariant, ...fields};
    const versions = new Map([[oldImage,['v1','v2','hide']], [oldVariant,['thumb']], [oldImage+'-unrelated',['keep']]]);
    const failure = {};
    const ref = offline.replacementRef = {
        async get() {
            const state = {...asset};
            return {id:'asset-123', exists:true, updateTime:String(revision), ref, data:() => state, get:field => state[field]};
        },
        async update(patch, {lastUpdateTime}) {
            assert.equal(lastUpdateTime,String(revision));
            if (patch.key && failure.swap) throw new Error('commit failed');
            for (const [field, value] of Object.entries(patch)) {
                if (value?.isEqual?.(FieldValue.delete())) delete asset[field];
                else asset[field] = value;
            }
            revision++;
            if (patch.key && failure.reply) throw new Error('commit reply lost');
            return {writeTime:String(revision)};
        },
    };
    offline.send = async ({input}) => {
        calls.push(input);
        if (input.Body) {
            assert.equal(asset.replacement.key,input.Key,'reserve the storage key before writing');
            versions.set(input.Key,['stage']);
            if (failure.upload) throw new Error('PUT reply lost');
        } else if (input.Prefix) {
            const matches = [...versions].filter(([key]) => key.startsWith(input.Prefix))
                .flatMap(([key,ids]) => ids.map(VersionId => ({Key:key,VersionId})));
            return {Versions:matches.filter(v => v.VersionId !== 'hide'), DeleteMarkers:matches.filter(v => v.VersionId === 'hide')};
        } else {
            assert.ok(input.VersionId,'deletion must name a version');
            assert.notEqual(input.Key,asset.key,'never remove the active bytes');
            if (failure.delete) throw new Error('cleanup failed');
            if (!failure.stillListed) versions.set(input.Key,versions.get(input.Key).filter(id => id !== input.VersionId));
        }
        return {};
    };
    return {asset,versions,failure};
}

test('replacement keeps the stable URL and verifies removal of old versions, markers and owned variants', async () => {
    const {asset,versions} = replacementFixture();
    const result = await replace();
    assert.equal(result.status,200);
    assert.equal((await result.json()).asset.url,'/api/images/asset-123');
    assert.equal(asset.replacement,undefined);
    assert.equal(asset.thumbnailKey,undefined);
    assert.deepEqual(versions.get(asset.key),['stage']);
    assert.deepEqual(versions.get(oldImage),[]);
    assert.deepEqual(versions.get(oldVariant),[]);
    assert.deepEqual(versions.get(oldImage+'-unrelated'),['keep']);
    for (const key of [oldImage,oldVariant]) assert.equal(calls.filter(c => c.Prefix === key).length,2);
});

test('shared variants and imports owned by another module keep their original bytes', async () => {
    let state = replacementFixture();
    offline.sharedKey = oldVariant;
    assert.match((await (await replace()).json()).message,/retained/);
    assert.deepEqual(state.versions.get(oldImage),['v1','v2','hide']);
    assert.deepEqual(state.versions.get(oldVariant),['thumb']);
    state = replacementFixture({key:'gallery/event/original.png', source:'imported'});
    state.versions.set(state.asset.key,['original']);
    assert.equal((await replace()).status,200);
    assert.deepEqual(state.versions.get('gallery/event/original.png'),['original']);
    assert.equal(state.asset.source,'upload');
});

test('storage still listing obsolete versions prevents success and retry does not upload again', async () => {
    const {asset,failure,versions} = replacementFixture();
    failure.stillListed = true;
    assert.equal((await replace()).status,503);
    assert.equal(asset.replacement.phase,'cleanup');
    assert.notEqual(asset.key,oldImage);
    assert.equal((await replace()).status,409);
    failure.stillListed = false;
    assert.equal((await retry()).status,200);
    assert.equal(asset.replacement,undefined);
    assert.deepEqual(versions.get(oldImage),[]);
    assert.equal(calls.filter(c => c.Body).length,1);
});

test('failed metadata swap rolls back the staged file and never removes the original', async () => {
    const {asset,failure,versions} = replacementFixture();
    failure.swap = true;
    assert.equal((await replace()).status,500);
    assert.deepEqual(versions.get(calls.find(c => c.Body).Key),[]);
    assert.equal(asset.replacement,undefined);
    assert.equal(asset.key,oldImage);
    assert.deepEqual(versions.get(oldImage),['v1','v2','hide']);
});

test('lost upload reply and failed rollback remain recoverable without overwriting the original', async () => {
    const {asset,failure,versions} = replacementFixture();
    failure.upload = failure.delete = true;
    assert.equal((await replace()).status,503);
    assert.equal(asset.key,oldImage);
    assert.equal(asset.replacement.phase,'uploading');
    assert.equal((await retry()).status,409);
    assert.equal(calls.length,1,'do not list or delete while a PUT may still be in flight');
    asset.replacement.startedAt -= 11 * 60_000;
    assert.equal((await retry()).status,503);
    assert.equal(asset.replacement.rollback,true);
    const [staged] = asset.replacement.keys;
    failure.delete = false;
    assert.equal((await retry()).status,200);
    assert.deepEqual(versions.get(staged),[]);
    assert.equal(asset.replacement,undefined);
});

test('lost Firestore success reply does not roll back committed bytes', async () => {
    const {asset,failure,versions} = replacementFixture();
    failure.reply = true;
    assert.equal((await replace()).status,200);
    assert.deepEqual(versions.get(asset.key),['stage']);
    assert.deepEqual(versions.get(oldImage),[]);
});

test('replacement and retry require gallery access; invalid bytes never reserve storage', async () => {
    const {asset} = replacementFixture();
    offline.ctx.permissions = ['alumni.manage'];
    assert.equal((await replace()).status,403);
    assert.equal((await retry()).status,403);
    offline.ctx.permissions = ['gallery.manage'];
    assert.equal((await replace(Buffer.from('not an image'))).status,400);
    assert.equal(asset.replacement,undefined);
    assert.deepEqual(calls,[]);
});

test("a failed transcode still stores original video and returns an honest, sanitized partial result", async () => {
    const box = (name, body) => {
        const data = Buffer.from(`....${name}${body}`);
        data.writeUInt32BE(data.length, 0);
        return data;
    };
    const movie = Buffer.concat([box("ftyp", "isom0000"), box("moov", "metadata"), box("mdat", "content")]);
    const res = await galleryUpload(form(movie, "event-1"));
    const outcome = await res.json();
    assert.equal(res.status, 200);
    assert.equal(outcome.processingStatus, "partial");
    assert.doesNotMatch(outcome.processingError, /internal details/);
    assert.deepEqual(calls[0].Body, movie);
    assert.equal(outcome.url, `/api/gallery/media?key=${encodeURIComponent(outcome.key)}`);
});

const { GET: status } = await import("../src/app/api/gallery/status/route.ts");
test("storage capability checks reject non-admin handoff accounts even with an active profile", async () => {
    offline.asset = {role: "ExCoreMember", status: "active"};
    offline.ctx = {uid: "member-1", isAdmin: false, isExCore: true, permissions: []};
    assert.equal((await status(mediaRequest())).status, 403);
    offline.ctx = {uid: "member-1", isAdmin: true, permissions: ["gallery.manage"]};
    const res = await status(mediaRequest());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("over-limit transcode output falls back to the accepted original without leaving an orphan", async () => {
    const movie = Buffer.from("1a45dfa3874282847765626d1853806701", "hex");
    offline.videoResult = {data: Buffer.alloc(storage.MAX_GALLERY_UPLOAD_BYTES + 1), contentType: "video/mp4"};
    const res = await galleryUpload(form(movie, "event-1"));
    assert.equal(res.status, 200);
    const outcome = await res.json();
    assert.equal(outcome.processingStatus, "partial");
    assert.equal(outcome.contentType, "video/webm");
    assert.equal(outcome.originalKey, undefined);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].Body, movie);
});

test("legacy flat gallery items may have event-scoped backfilled posters", async () => {
    const res = await galleryDelete(json({key: "gallery/movie.mp4", thumbnailKey: key}));
    assert.equal(res.status, 200);
    assert.deepEqual(calls.map(c => c.Prefix), [key, "gallery/movie.mp4"]);
});

test("gallery variant failures leave the primary file untouched for a safe retry", async () => {
    const seen = [];
    offline.send = async command => { seen.push(command.input.Prefix); throw new Error("provider unavailable"); };
    const res = await galleryDelete(json({key: "gallery/movie.mp4", thumbnailKey: key}));
    assert.equal(res.status, 500);
    assert.deepEqual(seen, [key]);
    assert.match((await res.json()).error, /retry/);
});

test("event editors can upload event images without inheriting gallery or resource privileges", async () => {
    offline.ctx = {uid: "event-editor", isAdmin:true, permissions:["events.edit"]};
    const photo = await sharp({create:{width:30,height:30,channels:3,background:"orange"}}).jpeg().toBuffer();
    assert.equal((await upload(form(photo,"event-images"))).status, 200);
    assert.equal((await upload(form(photo,"gallery"))).status, 403);
    assert.equal((await upload(form(photo,"resources"))).status, 403);
    const movie = Buffer.from("1a45dfa3874282847765626d1853806701", "hex");
    assert.equal((await upload(form(movie,"event-images"))).status, 400);
    assert.equal(calls.length, 1);
    offline.ctx = {uid: "event-viewer", isAdmin:true, permissions:["events.view"]};
    assert.equal((await upload(form(photo,"event-images"))).status, 403);
});

test("gallery photos publish stripped responsive siblings and remove the whole family", async () => {
    const photo = await sharp({create:{width: 3000, height: 1500, channels:3, background:"orange"}})
        .withMetadata({orientation: 6}).jpeg().toBuffer();
    const response = await galleryUpload(form(photo, "event-1"));
    const outcome = await response.json();
    assert.equal(response.status, 200);
    assert.match(outcome.blurDataURL, /^data:image\/webp;base64,/);
    assert.equal(calls.length, 3);
    const keys = calls.map(c => c.Key);
    const images = await Promise.all(calls.map(c => sharp(c.Body).metadata()));
    assert.deepEqual(images.map(m => m.width).sort((a,b)=>a-b), [384, 960, 1280]);
    assert.ok(images.every(m => !m.exif && m.height === 2*m.width));
    assert.equal(images.filter(m => m.format === "webp").length, 2);
    calls.length = 0;
    assert.equal((await galleryDelete(json({key: outcome.key}))).status, 200);
    assert.deepEqual(calls.map(c => c.Prefix).sort(), keys.sort());
});

test("a failed gallery publish cleans already-written derivatives via version-aware deletion", async () => {
    const photo = await sharp({create:{width:1200,height:800,channels:3,background:"red"}}).jpeg().toBuffer();
    const writes = [], removed = [];
    offline.send = async cmd => {
        if (cmd.input.Body) {
            if (writes.length) throw Error("provider failure");
            writes.push(cmd.input.Key);
        } else if (cmd.input.Prefix) removed.push(cmd.input.Prefix);
        return {};
    };
    assert.equal((await galleryUpload(form(photo,"event-1"))).status, 500);
    assert.equal(writes.length, 1);
    assert.ok(removed.includes(writes[0]));
});

test("generic profile uploads downsample and strip EXIF before storage", async () => {
    const photo = await sharp({create:{width:1600,height:800,channels:3,background:"blue"}}).withMetadata().jpeg().toBuffer();
    assert.equal((await upload(form(photo,"profiles"))).status, 200);
    const m = await sharp(calls[0].Body).metadata();
    assert.equal(m.width, 512);
    assert.equal(m.exif, undefined);
    assert.equal(m.format, "webp");
});

test("gallery video variants follow the master on deletion; raw recovery copies are not public", async () => {
    const movie = Buffer.from("1a45dfa3874282847765626d1853806701", "hex");
    offline.videoResult = {data: Buffer.from("transcoded"), mobileData: Buffer.from("small"), contentType:"video/mp4"};
    const result = await (await galleryUpload(form(movie,"event-1"))).json();
    assert.ok(calls.some(c => c.Key === result.key + ".360.mp4"));
    calls.length = 0;
    const original = new Request(`https://club.test/api/gallery/media?key=${encodeURIComponent(result.originalKey)}`);
    offline.ctx = null;
    assert.equal((await serve(original)).status, 403);
    assert.equal(calls.length, 0);
    offline.ctx = {uid: "member-1", isAdmin:true, permissions:["gallery.manage"]};
    offline.send = async cmd => { calls.push(cmd.input); return stored(movie, "video/webm"); };
    assert.equal((await serve(original)).headers.get("cache-control"), "private, no-store");
    assert.equal((await galleryDelete(json({key:result.key,originalKey:result.originalKey}))).status, 200);
    assert.ok(calls.some(c => c.Prefix === result.key + ".360.mp4"));
});

test("generic video uploads use the normalized master and disclose a fallback", async () => {
    const movie = Buffer.from("1a45dfa3874282847765626d1853806701", "hex");
    offline.videoResult = {data: Buffer.from("normalized"),contentType:"video/mp4"};
    const response = await upload(form(movie,"event-images"));
    assert.equal(response.status, 200);
    assert.equal(calls[0].ContentType, "video/mp4");
    assert.deepEqual(calls[0].Body,offline.videoResult.data);
    delete offline.videoResult;
    assert.equal((await (await upload(form(movie,"resources"))).json()).processingStatus,"partial");
    assert.deepEqual(calls[1].Body,movie);
});

test("mid-size gallery photos offer a retina preview without upscaling", async () => {
    const input = await sharp({create:{width:800,height:600,channels:3,background:"blue"}}).jpeg().toBuffer();
    const res = await galleryUpload(form(input,"event-1"));
    assert.equal(res.status,200);
    const widths = await Promise.all(calls.filter(c=>c.ContentType === "image/webp").map(async c=>(await sharp(c.Body).metadata()).width));
    assert.deepEqual(widths,[384,800]);
});

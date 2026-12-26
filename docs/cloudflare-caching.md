# Production CDN caching: reluclub.com

The production path is Cloudflare → Firebase Hosting CDN → Cloud Run (`asia-south1`) → private Backblaze B2 for media. The repository's `firebase.json` configures Firestore, Storage and emulators, **not** the deployed Hosting site or its rewrite. Check the active Hosting release separately; keep its rewrite, Cloudflare proxied DNS and Full (strict) TLS. The optional VPS nginx config is not the production origin described here and serves static files with its own policy.

## Origin audit and policy

Policies below are for successful, eligible responses; failures, protected paths and unverified media are not made public. Cloudflare must not override the origin to force caching.

| Path(s) | Before | New policy |
|---|---|---|
| `/_next/static/*` | Next fingerprinted asset caching | Unchanged: `public, max-age=31536000, immutable` |
| `/images/*`, `/avatars/*` | Next public-folder default, no explicit shared TTL | Exact shipped files: `public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800`. Missing, partial and failed precondition responses are not public. |
| `/icon.png`, `/apple-icon.png` | Next App Router metadata image handlers | Same bundled-asset policy on success. No `/favicon.ico` is shipped. |
| `/api/gallery/media` | Almost every valid B2 key received a one-year immutable policy | A full, inline, anonymous 200 at the canonical `?key=` URL: `public, max-age=300, s-maxage=3600` **only** with current public proof. Invalid/missing objects, storage errors, credentialed or Range requests, 206, unknown references and recovery originals: `private, no-store`. |
| `/api/images/[id]` | B2 responses had a day of stale revalidation; external 307s were public | A full anonymous 200 for a B2 image whose **stable alias** is published: `public, max-age=60, s-maxage=300`. Unreferenced aliases, non-images, external redirects, private keys, errors and credentialed requests: `private, no-store`. Direct aliases to recovery originals are denied before B2 access. |
| `/api/avatars` | No explicit success/error policy | Successful bundled listing: `public, max-age=3600, s-maxage=86400`. Credentialed/Range requests, missing/empty directory and errors: `private, no-store`. |
| `/_next/image` | Allowed B2 delivery routes, Stash URLs and selected remote hosts; Next could cache their transformed output | Only exact bundled image files, no remote or dynamic input. Next negotiates AVIF/WebP with `Vary: Accept`; direct delivery for dynamic images and existing B2 responsive sources. **Bypass Cloudflare**; do not add a rule without an explicitly verified format-aware cache key. |
| `/api/session` | `private, no-store` in route | Unchanged; preserve `Set-Cookie` for creation and logout. |
| `/api/admin/*` | Proxy no-store, some export handlers set plain `no-store` | `private, no-store` including exports. |
| `/api/forms/*`, `/api/registrations`, `/api/events/next`, `/api/ex-core/*` | Proxy no-store; some handlers set plain `no-store` | `private, no-store`. |
| `/api/cron/*`, `/api/birthday-send`, `/api/send-email`, `/api/media/upload` | Proxy no-store | `private, no-store`, including early origin/body rejection. |
| `/api/gallery/upload`, `/api/gallery/delete`, `/api/gallery/backfill-thumbnails`, `/api/gallery/status` | Proxy no-store | `private, no-store`. |
| `/api/health`, other/unknown API paths | Health excluded; most other paths covered | `private, no-store`. CDN must never substitute a cached readiness result. |
| `/auth/*`, `/profile`, `/admin`, configured workspace and descendants | Protected paths were no-store; nonce-bearing public HTML depended on Next defaults | `private, no-store` for dynamic HTML and RSC, with existing nonce and admin authorization/404 behavior intact. `robots.txt`/`sitemap.xml` remain CDN-bypassed. |

Public proof uses bounded, indexed equality/`in` reads with field projections. A gallery document must reference the object or a recognized generated master, and its parent must still exist in public `events`. For event banners/covers, only references in `events` count; legacy events without a publication flag remain eligible, but drafts, scheduled records not yet promoted, and archived events do not. Resource image/PDF URLs and thumbnails use public `resources`. Stash aliases referenced by published events, resources, alumni or public team directories can be cached. Personal upload namespaces (`profiles`, B2 `avatars`, `team_profiles`) never qualify, even when a person also appears in a public directory. User/admin/private collections, legacy URL forms not recognized by the indexed proof, and unproven raw Stash keys do not grant eligibility. A failed Firestore check leaves existing delivery working with `private, no-store`. **No-store is not access control**: existing key-based access is preserved except for the recovery-original alias hole. Unpublishing a document does not revoke access to a known raw key; remove or separately restrict the object when revocation is needed.

## Cloudflare Dashboard rules, in this order

Go to **Caching → Cache Rules** for `reluclub.com`. Audit existing Cache Rules, Page Rules, Workers, Origin Rules, Browser Cache TTL and URL transforms for conflicts first. The last matching rule wins for the same setting. Apply Rule 1 and Rule 4 as guardrails before enabling Rules 2 or 3. Use **Caching Level: Standard** and the **default cache key** (complete query string), not Ignore Query String or Query String Sort. Do not use global Cache Everything.

### 1. Bypass by default

```text
(http.host eq "reluclub.com")
```

**Cache eligibility:** Bypass cache.

### 2. Bundled static assets

```text
(http.host eq "reluclub.com" and
 http.request.method in {"GET" "HEAD"} and
 not http.request.headers.truncated and
 (
   starts_with(http.request.uri.path, "/_next/static/") or
   starts_with(http.request.uri.path, "/images/") or
   starts_with(http.request.uri.path, "/avatars/") or
   http.request.uri.path in {"/icon.png" "/apple-icon.png"}
 ) and
 not has_key(http.request.headers, "range") and
 not has_key(http.request.headers, "if-match") and
 not has_key(http.request.headers, "if-unmodified-since"))
```

**Cache eligibility:** Eligible for cache. **Edge TTL:** Use cache-control header if present, bypass cache if not. **Browser TTL:** Respect origin. **Cache key:** leave unset (default; preserve entire query). **TTL by status code:** leave unset; do not override origin errors. If an older deployment does not emit the expected static headers on both successes and failures, leave this rule off until rollout verification.

### 3. Verified public media API — initially disabled

```text
(http.host eq "reluclub.com" and
 http.request.method in {"GET" "HEAD"} and
 not http.request.headers.truncated and
 (
   http.request.uri.path in {"/api/gallery/media" "/api/avatars"} or
   starts_with(http.request.uri.path, "/api/images/")
 ) and
 not (http.cookie contains "__session=") and
 not has_key(http.request.headers, "authorization") and
 not has_key(http.request.headers, "range"))
```

Use the **same settings as Rule 2**. Do not add successful-status or default TTL overrides that can make `private`/`no-store` cacheable; do not strip `Set-Cookie`. Range is blocked at the edge and never public at the origin, including fallback 200s. Do not enable Cloudflare caching of 206. Deploy the origin patch first, clear superseded Firebase/Cloudflare entries, and verify public/private responses at **both layers** before enabling this rule. If the Firebase CDN or an existing policy does not preserve the origin directives, do not enable it.

### 4. Protected routes and request bypass — last

Replace `ADMIN_ENTRY_SEGMENT_PLACEHOLDER` in both locations **in the dashboard only** (bare segment, no leading slash in the substituted value). Never paste the real value into Git, tickets, screenshots or shared test logs. The bypass-by-default rule also covers the workspace if this placeholder is accidentally left unchanged.

```text
(http.host eq "reluclub.com" and
 (
   http.request.uri.path in {"/admin" "/auth" "/profile" "/__" "/_next/image" "/api" "/ADMIN_ENTRY_SEGMENT_PLACEHOLDER"} or
   starts_with(http.request.uri.path, "/admin/") or
   starts_with(http.request.uri.path, "/auth/") or
   starts_with(http.request.uri.path, "/profile/") or
   starts_with(http.request.uri.path, "/__/") or
   starts_with(http.request.uri.path, "/_next/image/") or
   starts_with(http.request.uri.path, "/ADMIN_ENTRY_SEGMENT_PLACEHOLDER/") or
   (starts_with(http.request.uri.path, "/api/") and
    (not (http.request.uri.path in {"/api/gallery/media" "/api/avatars"} or
          starts_with(http.request.uri.path, "/api/images/")) or
     http.cookie contains "__session=" or
     has_key(http.request.headers, "authorization"))) or
   has_key(http.request.headers, "range") or
   http.request.headers.truncated
 ))
```

**Cache eligibility:** Bypass cache. Firebase helper paths, including `/__/auth/*` and `/__/firebase/*`, remain Firebase-managed and must not be cached by Cloudflare.

### Zone settings and plan checks

- Verify the zone subscription and run each expression through the dashboard editor/Cloudflare Trace (if available). The rules use standard HTTP fields, `starts_with`, `has_key` on the case-normalized header map, and the default key rather than regex or a custom key. Cloudflare enables Origin Cache Control by default on Free/Pro/Business; enable it on Enterprise if necessary. If the exact **Edge TTL** mode or **Respect origin** is unavailable on the active plan, leave the affected rule disabled rather than using an override. The active subscription/rules were not accessible during this repository change.
- For cacheable JS/CSS/JSON, retain Brotli where available; use HTTP/3 where available. Neither is required for correctness. Use URL normalization consistently for rule matching and origin forwarding if enabled; test encoded B2 keys and Firebase helpers first. Do not rewrite or ignore query strings. Disable competing stale/error serving for media (including Always Online if it can affect these paths). Cloudflare may treat `s-maxage` as `proxy-revalidate`, so do not rely on it honoring the static stale-while-revalidate window.
- Consider Tiered Cache only after validating rules at the current traffic level and confirming plan availability. The upper tier contacts Firebase Hosting's anycast CDN, not Cloud Run directly; use Cloudflare cache analytics and Firebase/Cloud Run request counts to verify an improvement. No Worker or new storage/image service is required.

References: [Cloudflare rule settings](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/), [rule order](https://developers.cloudflare.com/cache/how-to/cache-rules/order/), [origin cache control](https://developers.cloudflare.com/cache/concepts/cache-control/), [cache keys](https://developers.cloudflare.com/cache/how-to/cache-keys/), [URL purge](https://developers.cloudflare.com/cache/how-to/purge-cache/purge-by-single-file/), [Firebase Hosting cache behavior](https://firebase.google.com/docs/hosting/manage-cache).

## Follow-up rollout: public reads, metadata and partial responses

- Maintain the per-request CSP nonce and keep HTML/RSC out of shared caches. The request-independent alumni, resources, and Ex-Core directory reads now have a hard 20-second, per-instance cache with in-flight deduplication. Failures aren't retained. Firestore remains the source of truth; direct admin writes become visible by the next successful read after expiry. Admin-derived team data, event lists, and scheduled-event promotion share only in-flight work; event details retain their request-local memoization. Client gallery listeners, schedule phase transitions, forms, and registration/capacity checks are unchanged.
- Add `/robots.txt` and `/sitemap.xml` to the static eligibility expression only after deploying this follow-up. Add a condition to that rule excluding these two paths when the request has `__session=`, Authorization, Range, or a Next RSC/router header. The origin shares only anonymous canonical metadata responses (`max-age=300, s-maxage=3600`). Do not add HTML, RSC, or the image optimizer to an edge rule; Cloudflare's default key does not separate AVIF/WebP by `Accept`.
- It is safe to stage Rule 3 for only `/api/avatars` and `/api/images/*` first: replace the `http.request.uri.path in {...}` clause with `http.request.uri.path eq "/api/avatars"`. Confirm repeated anonymous GETs hit on both paths, with cookie, authorization, and Range requests still bypassing. Firebase Hosting can produce a 206 from a cached public 200 even when Cloud Run does not mark ranges shareable. Production probes confirmed this didn't replace the full 200 for the avatar listing or published Image Stash URL, and Cloudflare bypassed the 206. Keep `/api/gallery/media` excluded until an approved published B2 video/PDF fixture passes the full/range and playback checks at both layers.
- Object deletions, alias replacement, unpublishing and emergency revocation still require the targeted purge procedure below; the directory TTL does not invalidate a cached B2 object or browser copy. No Cloudflare credentials or automatic purge privileges are added to Cloud Run.

## Invalidation and rollback

1. Record the exact URLs on the page before making the change, then update/remove the public reference and finish the app's existing storage operation. **Gallery deletion:** include the master, generated responsive/mobile siblings and poster. **Stash replacement or deletion:** purge the stable `/api/images/<id>` URL; purge any independently published direct object URLs if their content was removed. **Resource deletion or event unpublishing:** include PDFs, thumbnails, banners and affected gallery families; assets still referenced by other published records may remain eligible. **Public asset removal:** include the old path, query variants, and historically optimized URLs that might exist in the Firebase CDN; prefer a new filename when replacing a bundled asset. Keep the asset deployed until references to it are removed.
2. Use Cloudflare **Caching → Configuration → Purge Cache → Custom Purge → URL**, including the exact encoded `?key=...` and other query variants actually cached. Purge every served host if applicable. If entries were cached with request headers in the cache key, use the authenticated purge API from an operator environment with the matching headers, or a supported broader purge after approval. Cloudflare documents method-filtered rules as a possible single-file purge limitation; verify the result, and if URL purge does not clear the entry, use an approved supported broader purge with the affected scope bypassed. Never put Cloudflare tokens in application/client code.
3. Firebase Hosting has a separate cache. A Cloudflare purge may refill from a Firebase hit; verify with the approved Hosting hostname or with Cloudflare bypassed. A new Firebase Hosting release clears that site's CDN cache per Firebase documentation; a Cloud Run-only rollout is not proof of a Hosting purge. For urgent revocation, bypass the affected edge scope, remove/restrict origin access, clear Firebase via the approved release workflow, then purge Cloudflare and verify before re-enabling. Previously cached browser copies, including legacy one-year immutable copies, cannot be purged remotely; `no-store` on a new response cannot reach a browser already serving a cached copy.
4. To roll back edge behavior, disable Rules 3 and 2; keep Rules 1 and 4. Purge affected URLs if they could have been cached incorrectly. If application rollback is necessary, prefer a known safe revision with API caching disabled, and verify/purge Firebase as well. Do not re-enable media caching on the pre-fix origin; it emitted broadly public immutable responses and did not block recovery aliases. Report any suspected exposure using the incident process rather than relying on TTL alone.

## Post-deployment checks

For a local production-build smoke test (Node `26.15.1`, shell commands below), use synthetic workspace settings and no B2 credentials. Run the server in one terminal and `node tests/cdnSmoke.mjs` in another:

```bash
npm run build
cp -R public .next/standalone/
cp -R .next/static .next/standalone/.next/
HOSTNAME=127.0.0.1 PORT=3491 APP_ORIGIN=http://127.0.0.1:3491 \
  ADMIN_ENTRY_SEGMENT=cache-smoke-workspace node .next/standalone/server.js
```

Use the same location and exact query for repeated GETs; a warm upper tier or prior visitor can make the first request a HIT. Use dedicated published video/PDF/image fixtures and non-sensitive private test objects. Never paste live cookies into shared shell logs.

```bash
BASE=https://reluclub.com
VIDEO_URL="$BASE/api/gallery/media?key=REPLACE_WITH_URL_ENCODED_PUBLISHED_VIDEO_KEY"
PRIVATE_URL="$BASE/api/gallery/media?key=REPLACE_WITH_URL_ENCODED_PRIVATE_TEST_KEY"
STASH_URL="$BASE/api/images/REPLACE_WITH_PUBLISHED_ASSET_ID"
OPT="$BASE/_next/image?url=%2Fimages%2Fbanner.png&w=640&q=75"
headers() {
  curl -sS -D - -o /dev/null "$@" | awk 'tolower($0) ~ /^(http\/|age:|cache-control:|cf-cache-status:|cf-ray:|vary:|content-type:|content-range:|content-length:|x-cache:|x-cache-hits:|x-served-by:|x-nextjs-cache:|set-cookie:)/ { if (tolower($0) ~ /^set-cookie:/) print "Set-Cookie: [present; redacted]"; else print }'
}
for url in "$BASE/images/banner.png" "$BASE/api/avatars" "$STASH_URL"; do
  headers "$url"; headers "$url"
done
headers "$PRIVATE_URL"
headers "$BASE/api/health"
headers -H 'RSC: 1' "$BASE/profile"
headers -H 'Cookie: ***' "$STASH_URL"
headers -H 'Authorization: Bearer ***' "$BASE/api/avatars"
headers -H 'Range: bytes=0-127' "$VIDEO_URL"
# Test the same range on a published PDF, then verify a full GET separately on
# a small fixture to ensure the 206 never substitutes for the full 200.
headers -H 'Accept: image/avif' "$OPT"
headers -H 'Accept: image/webp' "$OPT"
headers "$BASE/_next/image?url=%2Fapi%2Favatars&w=640&q=75"
headers -X POST -H 'Content-Type: application/json' --data '{}' "$BASE/api/session"
headers -X DELETE -H "Origin: $BASE" -H 'X-ReLU-Session: 1' "$BASE/api/session"
```

Expected: public allowlisted URLs become `CF-Cache-Status: HIT` with the expected `Cache-Control` and usually `Age`. Private/credentialed/Range/optimizer responses must not show a Cloudflare HIT; `DYNAMIC` or `BYPASS` are normal. `X-Cache`, `X-Served-By`, and `X-Cache-Hits` are observed Firebase Hosting CDN signals, not Cloudflare HITs; `X-Nextjs-Cache` is Next internals. On a Cloudflare HIT, upstream headers may reflect the original fill, not a new Firebase request. Use approved test accounts in separate sessions for successful session creation/logout and workspace tests: verify cookie creation/clearing and existing attributes, `private, no-store`, distinct account results, no stored cookie replay, no shared HIT and unauthenticated workspace 404. Keep production media disabled if any of those checks fail.

# ReLU Club Website

Student site and staff workspace for the AI/ML and DSA club at Amrita Vishwa Vidyapeetham, Amaravati. Students can register for events, build teams, check in, submit forms and browse resources. Staff manage membership, events, responses, media and communications. This checkout is a staging candidate, not evidence of a live deployment.

## Start here

Use Node 26.15.1 (see `.nvmrc`), npm and the committed lockfile. The application uses Next.js 16.5.3 App Router, React 19.3.1, TypeScript, Tailwind, Firebase Authentication, Firestore, the Firebase Admin SDK, B2, Sharp and FFmpeg. Use Temurin JDK 25 (Firebase Tools 16.0.1) for rules tests and install FFmpeg/ffprobe for local video processing. The Docker runner includes FFmpeg.

```sh
npm ci
cp .env.example .env.local  # only if this file does not exist yet
# Fill using a disposable project, never a production export.
npm run dev -- --hostname 127.0.0.1
```

Use one canonical origin. Configure Firebase email/password login, authorized domains and verification/recovery templates. Create the intended Firestore database and set **both** database IDs to that exact name. Apply the repository rules to the intended staging database and storage bucket, not blindly to the default database. Verify indexes on staging: event plus participant membership queries in particular may need a composite index. A working emulator does not verify deployed indexes. Seed one verified, active CTO in the isolated environment through a trusted operator and review role permissions. Do not create a public bootstrap endpoint.

## Environment variables

All names are listed in [.env.example](.env.example) with placeholder values only.

| Variable | Kind | Used |
|---|---|---|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Public web config, **build-time** | Firebase web SDK in `src/lib/firebase.ts` |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Public web config, build-time | Firebase web SDK, CSP `frame-src` in `src/proxy.ts` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Public web config, build-time | Firebase web SDK; server fallback in `src/lib/firebaseAdmin.ts` |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Public web config, build-time | Storage uploads |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Public web config, build-time | Firebase web SDK |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Public web config, build-time | Firebase web SDK |
| `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` | Public, build-time, **optional** | Google Analytics, only when GA is linked to the Firebase project; empty = Analytics skipped cleanly |
| `FIREBASE_ADMIN_KEY` | **Runtime secret** | Firebase Admin SDK in `src/lib/firebaseAdmin.ts`: base64-encoded service-account JSON, single line |
| `EMAIL_USER` | **Runtime secret** | Gmail account for `/api/send-email` and the birthday mailer (Nodemailer) |
| `EMAIL_PASS` | **Runtime secret** | Gmail app password for the same account |
| `CLUB_TIMEZONE` | Runtime optional | Birthday mail: which calendar day counts as "today" (default `Asia/Kolkata`) |
| `CRON_SECRET` | **Runtime secret**, optional | Bearer token the birthday scheduler must present to `/api/cron/birthdays`; unset = scheduled mail disabled (`503`), manual sends from the dashboard still work |
| `B2_S3_ENDPOINT` | **Runtime secret** | Backblaze B2 S3 endpoint for the selected bucket |
| `B2_REGION` | **Runtime secret** | e.g. `eu-central-003` |
| `B2_BUCKET_NAME` | **Runtime secret** | staging or production bucket, never shared |
| `B2_APPLICATION_KEY_ID` | **Runtime secret** | B2 S3 key ID scoped to the bucket |
| `B2_APPLICATION_KEY` | **Runtime secret** | the corresponding key |
| `NEXT_PUBLIC_FIRESTORE_DATABASE_ID`, `FIRESTORE_DATABASE_ID` | Build / runtime | Identical database names; include parentheses for the default database |
| `NEXT_PUBLIC_SITE_URL` | Build | Public canonical URL used in metadata |
| `ADMIN_ENTRY_SEGMENT` | Server only | Unique random 12–64 character segment, starting alphanumeric; remaining characters may include `_` and `-`. No path separator. |
| `APP_ORIGIN` | Server only | Canonical HTTPS origin without trailing slash; loopback HTTP for local tests only |
| `ADMIN_REQUIRE_MFA` | Server only | Set to `true` after enrolling and testing TOTP for staff, including a recovery procedure |

Do not store credentials in public variables, build arguments, the repository or client logs. Use workload identity with application default credentials where available. Otherwise use a managed runtime secret; base64 is not encryption. Never set emulator hosts on a production service. Keep the B2 bucket private, scope credentials to it, and verify version/list/delete privileges only where needed. Audit legacy Firebase Storage access separately. See [gallery migration](docs/gallery-migration.md) before touching historical files. Migration and cleanup scripts are **not** startup steps.

## Workspace and security

### Two independent local modes

- **Isolated development**: `http://127.0.0.1:3423`, demo-relu / demo-db, Auth 9197, Firestore 8197. Use the emulator setup below for all automated workflows and destructive tests. Never point QA scripts at the live project.
- **Real Firebase preview** (Node version from `.nvmrc`): run `npm run dev:firebase -- ../Club-site/.env.local` from the upgrade checkout, or supply a private config path via `RELU_FIREBASE_ENV`. Sign in at `http://localhost:3425/auth/login` using your existing administrator credentials and enrolled MFA. Use **localhost**, not the numeric origin. Do not expose the dev server through a tunnel. The launcher binds only to loopback and runs a separate source snapshot; stop and restart after edits. If required by your environment, set `ADMIN_REQUIRE_MFA=true` before launch. Never disable an existing MFA requirement.
- The launcher checks that the Admin key and public web app refer to the same project, and both Firestore IDs match. It only passes selected Firebase settings to Next, not email, analytics, object storage or cron credentials. It generates an independent segment each start unless `RELU_PREVIEW_SEGMENT` is supplied privately. The emulator environment and secrets do not carry over.
- **Live reads are real**: Firebase rules, role records, approval dates, permissions, token verification and the server cookie still apply. Preview blocks content writes, Storage mutations, signup/reset, scheduled publication and non-allowlisted API requests. This is an application guard, not a replacement for IAM or Firebase rules. Only use trusted code and a trusted machine. Security operations remain real: sign-in metadata and login/logout audit records are updated; signing out revokes Firebase refresh tokens for this account across devices. Use the emulator for write workflows.
- From any public page, open **Account options → Manage Club**. Each opening checks the verified token and session belong to the same active administrator. Only the session handler resolves the private destination. If the session expires, sign in again. Pending and former members retain their scoped entry only.

### Release prerequisites (do not deploy during local testing)

Follow [the release runbook](docs/RELEASE.md). The Cloud Build deployment gate defaults to off. Never enable `_RELEASE_APPROVED` for a fork, CI build or untrusted branch.

Provision `relu-admin-entry` privately in Secret Manager. Use a random 48-character hex value without whitespace or a newline. Grant the Cloud Run runtime identity access to that secret only as needed. Set `_ADMIN_ENTRY_VERSION` to its **numeric** version, `_NEXT_PUBLIC_SITE_URL` to the canonical HTTPS origin, and use matching database IDs. These substitutions contain no segment value. Cloud Build rejects missing release inputs before image creation. Cloud Run receives `ADMIN_ENTRY_SEGMENT` by reference, and the container rejects malformed or missing configuration at startup. Set these inputs before triggering a release. To rotate, pin a new secret version and follow the rollout checks below.

### Private entry and rotation

- Use `/auth/login` on the configured origin. Bookmark `/api/session` on that same origin, not the private path. The session handler sends signed-out visitors to sign-in; after authentication, staff see only their allowed tools. The address bar after a successful staff sign-in shows the current private URL. Never paste it into an issue or screenshot.
- Local development: in an ignored `.env.development.local` set `ADMIN_ENTRY_SEGMENT` to a unique random segment (e.g. 24 random bytes encoded as hex) and `APP_ORIGIN` to the exact browser origin, including scheme and port, without a trailing slash. Use the local emulator project and matching database IDs. Process environment overrides dotenv; update the launcher if it exports either variable. Restart Next.js. Do not mix `localhost` and `127.0.0.1` or use production credentials with a demo instance.
- Production owner: on the **serving** Cloud Run revision, check `APP_ORIGIN` against the canonical HTTPS origin and `ADMIN_ENTRY_SEGMENT` against its server-only Secret Manager binding. Cloud Build references the pinned secret; the secret itself must already exist. Never use a `NEXT_PUBLIC_` key, plaintext build substitution, CLI argument containing the secret, or committed env file. Keep the existing MFA policy, runtime identity and other secret bindings. Grant secret access only to the service identity as needed.
- For rotation, create a separate secret version, bind the new pinned version to an approved revision and switch traffic together. Check a fresh staff login, resume, role restrictions, logout, and 404s for the old URL and signed-out direct access. Keep the previous version for rollback. Rotating a URL does not revoke sessions; use normal revocation if necessary.
- If login returns to a student profile, check the Firebase project, database, UID, active role, tenure and permissions. If the session exchange fails, check the exact origin, recent sign-in, required MFA and cookie acceptance. Never bypass these checks or publish a redirect from the legacy route.


Sign in through the normal login page. Successful staff login resolves the destination server-side. The legacy entry is not a redirect. Missing or invalid configuration disables workspace admission. Change the segment on all instances together, then test a fresh sign-in; retain the previous setting for rollback. Never share it in public docs or screenshots. The URL is not an authorization grant. See [architecture and data boundaries](docs/ARCHITECTURE.md).

Doomsday requires the active CTO, the matching session and a sign-in within five minutes. Review the proposed IDs before typing the confirmation. A plan expires in two minutes. Archive is not account suspension or a backup. Check the audit log before retrying a failed request. Test both transfer and recovery in staging, with a verified successor and an existing Activator role.

## Event types

In the staff workspace, open Events and create or edit an event. **Event type** offers General, Workshop, Tech talk and Hackathon. The public Events page can filter by type and both lists can search by type name. A Hackathon may be solo or team-based: configure team size, capacity, registration dates and approval separately. Changing the type does not change those settings or publish a draft.

`src/lib/eventTypes.ts` defines the shared labels and allowed values. Stored `eventType` values are `general`, `workshop`, `talk` and `hackathon`. Existing events without the field appear as General and need no migration. The API rejects unsupported types. The emulator scenarios check persistence from draft through archival, and the browser test saves and reopens a Hackathon draft.

## Quality gates

```sh
npm ci
npm audit
npm run lint
npx tsc --noEmit
npm test
npm run test:rules
npm run build
npm start
```

`npm start` runs the standalone launcher. The rules command uses disposable Firestore and Storage emulators. Never run live storage deletion tests or account-management scripts as ordinary tests. For Auth/Firestore integration, run a separate local emulator configuration with `demo-relu`, Auth on 9197 and Firestore on 8197. Bind to 127.0.0.1, load the current rules and set `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9197` and `FIRESTORE_EMULATOR_HOST=127.0.0.1:8197` for the app and tests. Use project `demo-relu`, database `demo-db`, a fresh local entry segment and `APP_ORIGIN=http://127.0.0.1:3422`. Build with these public settings and start with `HOSTNAME=127.0.0.1 PORT=3422`.

Run `node tests/publicMotionBrowser.mjs` and `node tests/accountMenuBrowser.mjs` to exercise the split hero, starfield, keyboard interactions, reduced motion and staff-only menu. Run `node tests/localWorkspace.mjs` before `node tests/workspaceBrowser.mjs`. Run `node tests/formRetryBrowser.mjs` to drop the first successful form response and check that retrying preserves one record. These write disposable fixtures and exercise maintenance, authorization, rosters, attendance and forms. The browser test needs Chrome and Playwright (optional `PLAYWRIGHT_MODULE` module URL and `QA_SCREEN_DIR` ending in a separator). `node tests/mediaBrowser.mjs` uses Playwright, FFmpeg and local fixtures. Keep test tools outside the production image. Do not substitute production credentials if an emulator fails.

## Release and maintenance

1. Record the current service revision, build configuration, rules, index definitions and secret versions. Back up Firestore, Auth and B2 versions separately and restore into an isolated project to verify recoverability. Restrict exports like production data. Do not assume rollback restores deleted records.
2. Review `cloudbuild.yaml` before invoking it: it contains a deploy step. Confirm project, region, service, domain, public build variables, runtime database ID and secret mappings. Provision the workspace settings on the target service first. For a VPS use [the runbook](deploy/vps/DEPLOY.md), its preflight script, nginx and the runtime env template. Do not enable two birthday schedulers.
3. Build and scan the standalone container. It listens on 8080 by default. For a manual release include `.next/standalone`, `.next/static` and `public`. Use HTTPS, restrict upstream access and avoid caching personalized responses. `GET /api/health` confirms process readiness only. Verify login, restricted accounts, enrollment, mail, storage, media range requests, mobile flows and database reads separately.
4. Before switching traffic, test rules and code together, review legacy admin records and make explicit grants. The new rules block old direct event writes. Freeze administrative edits during cutover. Keep old drafts private and check that existing public event documents contain no secrets or unpublished content. There is no automatic production migration.
5. On regressions stop writes, return traffic to the previous revision or use the VPS rollback script, and restore matching runtime settings. Keep protective rules unless a reviewed compatible rollback requires changes. Reconcile new submissions, archives and event drafts before resuming writes. Never overwrite live data with an old export as a routine rollback.
6. Review audit failures, failed transcodes, rate-limit volume and storage versions. Consider TTL for `expiresAt` on `_maintenance` and `_rateLimits` after reviewing cost and retention. Never expire `_profileArchive` as if it were a preview. Review dependencies and CI results before each release.
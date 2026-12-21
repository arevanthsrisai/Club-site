# ReLU release runbook

## Scope and approval

A push to the personal fork is for review only. Its GitHub Actions workflow runs checks, not a deployment. Check external integrations separately. Do not connect a fork or pull request to a privileged trigger. A successful CI build is not approval to publish. Only a trusted operator should release reviewed code from the official repository.

## Validate without deploying

1. Use the Node version in `.nvmrc`, `npm ci`, `npm audit --audit-level=high`, `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run test:rules`, and `npm run build`. Use Temurin JDK 25 (Firebase Tools 16.0.1) for rules. Never import production credentials into CI or emulator tests.
2. Use the disposable workspace procedure in [README](../README.md). Check student, scoped staff, revoked and CTO accounts, capacity races, exports, retries and event publication. Check the responsive account menu and the animated sky in normal and reduced motion. Keep private QA files out of Git and Docker.
3. Build and scan the Docker image locally. `/api/health` checks only the process. The image includes a Cloud Run startup check; a missing or malformed private segment or origin must prevent readiness.

## Cloud Run configuration

The repository’s `cloudbuild.yaml` **contains a deploy step**. Do not run it just to test the build. Use a protected, approval-required release trigger. `_RELEASE_APPROVED` defaults to `false`; only supply `true` on a separately approved release. The switch is a guardrail, not a substitute for IAM. Restrict which principals can run builds with deployment permissions.

| Location | Required settings |
| --- | --- |
| Cloud Build substitutions | `_NEXT_PUBLIC_FIREBASE_API_KEY`, `_NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `_NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `_NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `_NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `_NEXT_PUBLIC_FIREBASE_APP_ID`, `_NEXT_PUBLIC_SITE_URL`, `_NEXT_PUBLIC_FIRESTORE_DATABASE_ID`, `_FIRESTORE_DATABASE_ID`, `_ADMIN_ENTRY_VERSION`. Optional `_NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID`. |
| Origin and database | Use the canonical HTTPS origin without a trailing slash. It also sets runtime `APP_ORIGIN`. Both database IDs must match the intended database. Browser values are compiled into the image. |
| Runtime secrets | Bind `ADMIN_ENTRY_SEGMENT` from `relu-admin-entry` at the pinned positive numeric `_ADMIN_ENTRY_VERSION`. The other mappings are `FIREBASE_ADMIN_KEY` from `firebase-admin-key` (base64 service account JSON), `EMAIL_PASS` from `email-pass`, `B2_APPLICATION_KEY_ID` from `b2-application-key-id` and `B2_APPLICATION_KEY` from `b2-application-key`. Grant only necessary secret access to the service identity. |
| Runtime configuration | Verify `_EMAIL_USER`, `_CLUB_TIMEZONE`, `_B2_BUCKET_NAME`, `_B2_REGION` and `_B2_S3_ENDPOINT` before release. Preserve `ADMIN_REQUIRE_MFA` on the service; verify TOTP enrollment and recovery. `CRON_SECRET` is optional and requires a separate secret binding and scheduler. Do not run duplicate schedulers. |

Generate a fresh random workspace segment privately (48 hex characters, no slash or newline). Never use a public build variable for it. A new version requires a coordinated traffic cutover. Keep the prior version for rollback. Never log the private destination, session cookies or bearer tokens.

## Database and runtime checks

- `firestore.indexes.json` declares the `registrations` index for event ID and participant membership. Reconcile this file with existing indexes in the intended database; do not remove unrelated indexes. Wait for the index to be ready and test member registration lookup there. Emulator tests do not prove cloud index availability.
- Storage rules consult the **default** Firestore database. A named Firestore clone does not isolate Storage permissions. Use a separate test project and bucket. Never direct automated tests at the live project.
- Cloud Build checks all six public Firebase inputs, rejects emulator project identifiers and uses a unique `$BUILD_ID` image tag so concurrent builds cannot select each other's image. Keep the pinned admin secret, HTTPS origin and database configured at runtime.
- Run `java -version` and `javac -version` before `npm run test:rules`. Only emulator jobs require Temurin 25. Neither the Next.js runtime nor the final container needs a JDK.

## Cutover and rollback

- Confirm the service, project, runtime identity, authorized Firebase domains, mail settings and B2 access. Back up data, freeze writes during migration, verify named-database rules, Storage rules and composite indexes. Review active admin status, approval timestamps and explicit role grants. No automatic migration is performed.
- Test on staging before traffic changes. Sign in through `/auth/login`, open **Manage Club** and resume via `/api/session`. Verify the dashboard and nested pages, denial of direct `/admin` and unauthenticated access, revocation, and logout. Check deployed media ranges, registration, forms and mail separately.
- If a gate fails, keep traffic on the last working revision or restore its traffic and compatible secret versions. Reconcile data changes before re-enabling writes. Never roll back authorization by opening public routes or disabling rules.

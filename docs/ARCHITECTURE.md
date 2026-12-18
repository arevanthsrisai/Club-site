# Architecture and data boundaries

## Requests and identity

Public pages live under `src/app/(public)`. `src/proxy.ts` sets request-specific CSP and rejects cross-origin mutations, blocks the old workspace path, verifies the server session and rewrites approved requests internally. `src/app/admin/layout.tsx` repeats the access check. `Workspace` resolves internal links. The client guard checks that Firebase and the server represent the same account; it is not the security boundary.

`/api/session` exchanges a freshly authenticated Firebase ID token for an HTTP-only, Secure, SameSite=Strict session with an eight-hour ceiling. Logout clears the cookie and requests token revocation. `serverAuth.ts`, `serverAuthz.ts` and `accessPolicy.ts` verify tokens and current account state, separate onboarding and former members, and resolve permissions. Server handlers must authorize independently because the Admin SDK bypasses Firestore rules. Browser SDK calls are constrained by rules, not by server session cookies. Enabling server MFA alone does not add a second-factor check to every direct SDK read.

## Administrative access

`admins` holds account state. `club_roles` holds labels, ordering, limits and explicit grants. Rank does not grant access; the CTO is a protected security role. A missing permissions list does not confer broad access. Broad `events.manage` includes legacy form management; prefer the narrower event and form grants. Do not treat a display position or permission to create a record as permission to export data. Review actual grants after any role migration.

The role API checks current authority and seat occupancy transactionally. Doomsday uses `_maintenance` for actor-bound, expiring previews, rechecks record versions and consumes the plan with its audit event. Profile moves use `_profileArchive`; they leave authentication, registrations and media alone. A preview examines at most 100 records and selects at most 25. Check for skipped records rather than assuming a full sweep. Transfer demotes the former CTO in the same transaction. Database inspection is read-only. Server audit events are distinct from client annotations; not every server operation uses transactional logging.

## Events and attendance

The public home card requests `/api/events/next` rather than opening a Firestore listener. The server checks publication and end time, returns at most one event (ID, status, title, date and venue), and shares the query for up to 30 seconds per instance. A removed listing may remain on that card briefly. The card is not an authorization source. Failed reads are not cached. This reduces duplicate reads but still scans matching upcoming/ongoing records, not a fixed-size query.

The event detail page and metadata share a request-local lookup. Only display fields from a published event are included in the initial HTML and client props. The browser subscribes to subsequent changes and gallery updates. Keep private values out of public event documents: the browser subscription is subject to document-level Firestore rules, not the HTML projection. `eventType` is a display classification; changing it never grants permissions or adjusts enrollment.

`events` is public; `event_drafts` holds draft, scheduled and archived documents. Due events are promoted on a subsequent event request, not by a clock-triggered worker. `src/services/eventPolicy.ts` validates lifecycle settings. Registration transactions read the roster and update an event revision to coordinate concurrent changes. This favors correctness for club-sized events but costs reads proportional to the roster. `registrations` holds participant IDs; `invitations` tracks consent. Staff approval, participant updates and waiting lists are separate from attendance.

`event_secrets` and `attendance_sessions` keep codes out of public events. Check-ins use active session IDs and per-participant records in `attendance_records`. Manual corrections require a current session. This is a code-based check-in, not QR authentication. `feedbacks` records participant feedback. Client writes to protected workflow collections are denied. Deleting an event does not imply permission to erase linked form histories.

## Forms

`forms` contains public metadata and unrestricted questions. Restricted question sets and audience lists use the server-only private access document. Response documents in `form_submissions` retain the version and field snapshot. The submit transaction checks availability, audience, validation, duplicate policy, request identity and capacity. Edits to published forms use optimistic versions. Verify legacy submissions against the preserved legacy fields; do not infer missing historical labels. Small PNG/PDF attachments are stored with the response (128 KiB per file). Never render arbitrary attachments as HTML. The server export module is separate from browser format definitions.

## Media and operations

B2 stores object families. Media handlers validate keys, file signatures and bounds, process images with Sharp and use bounded FFmpeg jobs for video. Native browser playback chooses available variants and avoids loading every video. Never place private objects under public cache keys. Recovery content is distinct from immutable public derivatives. Verify the deployment’s bucket policy, CORS, key scopes, version handling and deletion behavior with disposable staging objects.

Production rate limiting uses Firestore transactions. Review database indexes, TTL, costs and logs with each release. See the root README for setup, staging, backups and rollback. Existing historical audit documents are not release attestations.

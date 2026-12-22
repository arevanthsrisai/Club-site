// Security rules tests. Run with `npm run test:rules` (starts the Firestore and Storage emulators).
import { test, before, after } from 'node:test';
import './rules.projection.mjs';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, addDoc, Timestamp, serverTimestamp, writeBatch, and, or } from 'firebase/firestore';
import { ref, uploadBytes, deleteObject, getMetadata, listAll } from 'firebase/storage';

let env;
const fs = (uid) => (uid ? env.authenticatedContext(uid, { email: `${uid}@example.org`, auth_time: Math.floor(Date.now() / 1000) }) : env.unauthenticatedContext()).firestore();
const st = (uid) => (uid ? env.authenticatedContext(uid, { email: `${uid}@example.org`, auth_time: Math.floor(Date.now() / 1000) }) : env.unauthenticatedContext()).storage();
const png = new Uint8Array([137, 80, 78, 71]);

before(async () => {
  for (const key of ['FIRESTORE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST']) {
    if (!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(process.env[key] ?? '')) throw new Error(`Expected local ${key}`);
  }
  if (process.env.GCLOUD_PROJECT !== 'demo-relu') throw new Error('Use the demo-relu emulators only');
  env = await initializeTestEnvironment({
    projectId: 'demo-relu',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = Timestamp.now();
    const daysAgo = days => Timestamp.fromMillis(now.toMillis() - days * 86400000);
    const person = (uid, role, extra = {}) => setDoc(doc(db, `admins/${uid}`), {
      uid, role, status: 'active', createdAt: now, ...extra,
    });
    await person('cto', 'CTO', { createdAt: daysAgo(1000) });
    await person('act', 'Activator');
    await person('onb', 'Activator', { status: 'onboarding' });
    await person('graduate', 'Activator', { status: 'onboarding' });
    await person('pend', 'pending');
    await person('lead', 'Events_Lead', { createdAt: daysAgo(900), approvedAt: daysAgo(729) });
    await person('media', 'Media');
    await person('inbox', 'Inbox');
    await person('reader', 'Reader');
    await person('excore', 'ExCoreMember');
    await person('excore-legacy', 'Events_Lead', { exCoreAt: now });
    await person('legacy-cto', 'CTO', { exCoreAt: now });
    await person('suspended', 'Events_Lead', { status: 'suspended' });
    await person('suspended-cto', 'CTO', { status: 'suspended' });
    await person('expired', 'Events_Lead', { approvedAt: daysAgo(730) });
    await person('future', 'Events_Lead', { approvedAt: daysAgo(-1) });
    await person('invalid', 'Events_Lead', { approvedAt: 'yesterday' });
    await person('unknown', 'Missing');
    await person('legacy', 'Legacy');
    await person('malformed', 'Malformed');
    await person('empty', 'Empty');
    await setDoc(doc(db, 'club_roles/Activator'), { permissions: [] });
    await setDoc(doc(db, 'club_roles/Events_Lead'), { permissions: ['events.manage'] });
    await setDoc(doc(db, 'club_roles/Inbox'), { permissions: ['messages.manage'] });
    await setDoc(doc(db, 'club_roles/Media'), { permissions: ['gallery.manage'] });
    await setDoc(doc(db, 'club_roles/Reader'), { permissions: ['students.view'] });
    await setDoc(doc(db, 'club_roles/Legacy'), { label: 'Legacy' });
    await setDoc(doc(db, 'club_roles/Malformed'), { permissions: { 'events.manage': true } });
    await setDoc(doc(db, 'club_roles/Empty'), { permissions: [] });
    await setDoc(doc(db, 'attendance_sessions/a1'), { code: '1234', eventId: 'e1' });
    await setDoc(doc(db, 'settings/birthday_emails'), { sentToday: { emails: ['private@example.org'] } });
    await setDoc(doc(db, 'ex_core_members/m1'), { linkedUserId: 'excore' });
    await setDoc(doc(db, 'users/s1'), { uid: 's1', mobile: '9999999999' });
    await setDoc(doc(db, 'users/s2'), { uid: 's2', mobile: '8888888888' });
    await setDoc(doc(db, 'events/e1'), { title: 'E1', registrationStatus: 'open', attendanceStatus: 'active' });
    await setDoc(doc(db, 'forms/f_pub'), { title: 'Public Form', status: 'published', fields: [] });
    await setDoc(doc(db, 'forms/f_draft'), { title: 'Draft Form', status: 'draft', fields: [] });
    await setDoc(doc(db, 'form_submissions/fp_stu'), { formId: 'f_pub', answers: { a: 'x' }, userName: 'Stu', userEmail: 's@example.com' });
    await setDoc(doc(db, 'event_secrets/e1'), { sessionId: 'a1', code: '1234' });
    await setDoc(doc(db, 'registrations/e1_s1'), { eventId: 'e1', userId: 's1', participantIds: ['s1', 's3'], status: 'registered' });
    await setDoc(doc(db, 'invitations/e1_s3'), { eventId: 'e1', targetUserId: 's3', senderId: 's1', registrationId: 'e1_s1', status: 'pending' });
    await setDoc(doc(db, 'feedbacks/f1'), { userId: 's1', eventId: 'e1' });
    await ctx.storage().ref('internal/secret.txt').put(png, { contentType: 'text/plain' });
    await ctx.storage().ref('events/existing.png').put(png, { contentType: 'image/png' });
  });
});

after(async () => { if (env) await env.cleanup(); });

test('admin escalation is blocked', async () => {
  await assertFails(updateDoc(doc(fs('act'), 'admins/act'), { role: 'CTO' }));
  await assertFails(updateDoc(doc(fs('act'), 'admins/onb'), { role: 'President' }));
  await assertFails(updateDoc(doc(fs('onb'), 'admins/onb'), { role: 'CTO', status: 'active' }));
  await assertFails(updateDoc(doc(fs('act'), 'admins/act'), { approvedAt: Timestamp.now() }));
  await assertFails(updateDoc(doc(fs('act'), 'admins/act'), { status: 'onboarding' }));
  await assertFails(updateDoc(doc(fs('cto'), 'admins/graduate'), { role: 'Mentor' }));
  await assertSucceeds(updateDoc(doc(fs('graduate'), 'admins/graduate'), { status: 'active', displayName: 'X', socials: {} }));
  await assertSucceeds(updateDoc(doc(fs('act'), 'admins/act'), { displayName: 'Y', photoURL: null }));
});

test('custom roles count as admins, pending does not', async () => {
  await assertFails(updateDoc(doc(fs('lead'), 'events/e1'), { title: 'E1' }));
  await assertFails(uploadBytes(ref(st('lead'), 'gallery/x.png'), png, { contentType: 'image/png' }));
  await assertSucceeds(uploadBytes(ref(st('media'), 'gallery/x.png'), png, { contentType: 'image/png' }));
  await assertFails(updateDoc(doc(fs('pend'), 'events/e1'), { title: 'E1' }));
  await assertFails(uploadBytes(ref(st('pend'), 'gallery/y.png'), png, { contentType: 'image/png' }));
  await assertFails(updateDoc(doc(fs('s1'), 'events/e1'), { title: 'E1' }));
});

test('Ex-Core accounts have zero admin control but keep their own profile settings', async () => {
  // Their own account profile stays editable (display name / socials).
  await assertSucceeds(updateDoc(doc(fs('excore'), 'admins/excore'), { displayName: 'Ex', socials: {} }));
  await assertSucceeds(getDoc(doc(fs('excore'), 'admins/excore')));

  // No admin reading surface: team list, student data, messages, logs, secrets.
  await assertFails(getDocs(collection(fs('excore'), 'admins')));
  await assertFails(getDoc(doc(fs('excore'), 'admins/cto')));
  await assertFails(getDoc(doc(fs('excore'), 'users/s1')));
  await assertFails(getDocs(collection(fs('excore'), 'messages')));
  await assertFails(getDocs(collection(fs('excore'), 'audit_logs')));
  await assertFails(getDoc(doc(fs('excore'), 'event_secrets/e1')));

  // No admin writing surface: events, gallery, resources, alumni, settings.
  await assertFails(updateDoc(doc(fs('excore'), 'events/e1'), { title: 'Hijacked' }));
  await assertFails(setDoc(doc(fs('excore'), 'gallery/g1'), { src: 'x' }));
  await assertFails(setDoc(doc(fs('excore'), 'resources/r1'), { title: 'x' }));
  await assertFails(setDoc(doc(fs('excore'), 'alumni/a1'), { name: 'x' }));
  await assertFails(setDoc(doc(fs('excore'), 'club_roles/Hacked'), { label: 'X', rank: 0, limit: null }));

  // A linked account may read its own hand-off, never the full directory.
  await assertSucceeds(getDoc(doc(fs('excore'), 'ex_core_members/m1')));
  await assertFails(getDocs(collection(fs('excore'), 'ex_core_members')));
});

test('legacy Ex-Core hand-offs (exCoreAt) also have zero admin control', async () => {
  await assertSucceeds(getDoc(doc(fs('excore-legacy'), 'admins/excore-legacy')));
  await assertFails(getDocs(collection(fs('excore-legacy'), 'admins')));
  await assertFails(getDoc(doc(fs('excore-legacy'), 'users/s1')));
  await assertFails(updateDoc(doc(fs('excore-legacy'), 'events/e1'), { title: 'Hijacked' }));
  await assertFails(getDoc(doc(fs('excore-legacy'), 'event_secrets/e1')));
});

test('club roles: signed-in read, writes only via server', async () => {
  await assertFails(getDoc(doc(fs(null), 'club_roles/President')));
  await assertSucceeds(getDoc(doc(fs('act'), 'club_roles/Activator')));
  await assertFails(setDoc(doc(fs('cto'), 'club_roles/Another'), { label: 'Another', rank: 10, limit: 2, permissions: [] }));
  await assertFails(setDoc(doc(fs('act'), 'club_roles/Events_Lead'), { label: 'Hacked', rank: 0, limit: null }));
  await assertFails(setDoc(doc(fs('lead'), 'club_roles/X'), { label: 'X', rank: 0, limit: 1 }));
  await assertFails(setDoc(doc(fs('s1'), 'club_roles/X'), { label: 'X', rank: 0, limit: 1 }));
});

test('admin self-signup only as pending', async () => {
  await assertSucceeds(setDoc(doc(fs('new1'), 'admins/new1'), { uid: 'new1', email: 'new1@example.org', role: 'pending', createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(fs('new2'), 'admins/new2'), { uid: 'new2', email: 'new2@example.org', role: 'CTO', createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(fs('new3'), 'admins/new3'), { uid: 'new3', email: 'new3@example.org', role: 'pending', status: 'active', createdAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(fs('pend'), 'admins/pend'), { role: 'Activator' }));
});

test('admin profiles are not exposed to students or pending admins', async () => {
  await assertFails(getDocs(collection(fs('s2'), 'admins')));
  await assertFails(getDocs(collection(fs('pend'), 'admins')));
  await assertFails(getDoc(doc(fs('s2'), 'admins/cto')));
  await assertSucceeds(getDoc(doc(fs('s2'), 'admins/s2')));
  await assertFails(getDocs(collection(fs('act'), 'admins')));
  await assertFails(getDocs(collection(fs('suspended'), 'club_roles')));
  await assertFails(getDocs(collection(fs('pend'), 'club_roles')));
  await assertSucceeds(getDocs(collection(fs('cto'), 'admins')));
});

test('attendance code is admin-only', async () => {
  await assertSucceeds(getDoc(doc(fs(null), 'events/e1')));
  await assertFails(getDoc(doc(fs('s1'), 'event_secrets/e1')));
  await assertFails(getDoc(doc(fs(null), 'event_secrets/e1')));
  await assertSucceeds(getDoc(doc(fs('lead'), 'event_secrets/e1')));
  await assertFails(updateDoc(doc(fs('s1'), 'events/e1'), { avgRating: 5 }));
});

test('registrations: participants only, no student writes', async () => {
  await assertFails(getDoc(doc(fs('s2'), 'registrations/e1_s1')));
  await assertSucceeds(getDoc(doc(fs('s3'), 'registrations/e1_s1')));
  await assertFails(getDoc(doc(fs('s2'), 'registrations/e1_s2')));
  await assertSucceeds(getDocs(query(collection(fs('s3'), 'registrations'), where('eventId', '==', 'e1'), where('participantIds', 'array-contains', 's3'))));
  await assertFails(getDocs(query(collection(fs('s2'), 'registrations'), where('eventId', '==', 'e1'))));
  await assertFails(updateDoc(doc(fs('s1'), 'registrations/e1_s1'), { status: 'attended' }));
  await assertFails(setDoc(doc(fs('s2'), 'registrations/e1_s2'), { eventId: 'e1', userId: 's2', participantIds: ['s2'] }));
  await assertSucceeds(getDocs(query(collection(fs('lead'), 'registrations'), where('eventId', '==', 'e1'))));
  await assertFails(updateDoc(doc(fs('lead'), 'registrations/e1_s1'), { status: 'attended' }));
});

test('feedback, invitations, users', async () => {
  await assertFails(addDoc(collection(fs('s1'), 'feedbacks'), { userId: 's1', eventId: 'e1' }));
  await assertSucceeds(getDoc(doc(fs('s1'), 'feedbacks/f1')));
  await assertFails(getDoc(doc(fs('s2'), 'feedbacks/f1')));
  await assertSucceeds(getDocs(query(collection(fs('s1'), 'invitations'), and(where('registrationId', '==', 'e1_s1'), or(where('senderId', '==', 's1'), where('targetUserId', '==', 's1'))))));
  await assertFails(getDocs(query(collection(fs('s2'), 'invitations'), where('registrationId', '==', 'e1_s1'))));
  await assertSucceeds(getDocs(query(collection(fs('s3'), 'invitations'), where('targetUserId', '==', 's3'))));
  await assertFails(setDoc(doc(fs('s1'), 'invitations/e1_s2'), { status: 'pending' }));
  await assertFails(getDoc(doc(fs('s2'), 'users/s1')));
  await assertFails(getDocs(collection(fs('s2'), 'users')));
  await assertSucceeds(getDoc(doc(fs('reader'), 'users/s1')));
  const s2Db = env.authenticatedContext('s2', { email: 's2@av.students.amrita.edu', auth_time: Math.floor(Date.now() / 1000) }).firestore();
  await assertSucceeds(updateDoc(doc(s2Db, 'users/s2'), { displayName: 'S2' }));
  await assertFails(deleteDoc(doc(s2Db, 'users/s2')));
});

test('audit logs and messages', async () => {
  await assertFails(addDoc(collection(fs('s1'), 'audit_logs'), { actorUid: 's1', action: 'x' }));
  await assertFails(addDoc(collection(fs('act'), 'audit_logs'), { actorUid: 'cto', action: 'x' }));
  await assertFails(addDoc(collection(fs('act'), 'audit_logs'), { actorUid: 'act', action: 'x' }));
  await assertSucceeds(addDoc(collection(fs('lead'), 'audit_logs'), { actorUid: 'lead', actorName: 'Lead', action: 'x', details: {}, timestamp: serverTimestamp(), source: 'client' }));
  await assertSucceeds(addDoc(collection(fs(null), 'messages'), { name: 'n', email: 'e@x', subject: 's', message: 'm', timestamp: serverTimestamp() }));
  await assertFails(addDoc(collection(fs(null), 'messages'), { name: 'n', email: 'e@x', subject: 's', message: 'm', timestamp: serverTimestamp(), extra: 1 }));
});

test('message workflow: solved flag and reminders are admin-only', async () => {
  // Anyone can send a message; the admin can then toggle solved and set a reminder.
  const msgRef = doc(fs(null), 'messages/m1');
  await assertSucceeds(setDoc(msgRef, { name: 'n', email: 'e@x', subject: 's', message: 'm', timestamp: serverTimestamp() }));

  // Admin toggles solved + solvedAt
  await assertSucceeds(updateDoc(doc(fs('inbox'), 'messages/m1'), { solved: true, solvedAt: Timestamp.now() }));
  // Admin clears solved
  await assertSucceeds(updateDoc(doc(fs('inbox'), 'messages/m1'), { solved: false, solvedAt: null }));
  // Admin sets a follow-up reminder
  await assertSucceeds(updateDoc(doc(fs('inbox'), 'messages/m1'), { reminderAt: Timestamp.fromDate(new Date(Date.now() + 86400000)) }));
  // Admin clears the reminder
  await assertSucceeds(updateDoc(doc(fs('inbox'), 'messages/m1'), { reminderAt: null }));

  // Only the solved/solvedAt/reminderAt keys may change
  await assertFails(updateDoc(doc(fs('inbox'), 'messages/m1'), { subject: 'hacked' }));
  await assertFails(updateDoc(doc(fs('inbox'), 'messages/m1'), { solved: 'yes' }));
  await assertFails(updateDoc(doc(fs('inbox'), 'messages/m1'), { solvedAt: 'not-a-timestamp' }));
  await assertFails(updateDoc(doc(fs('inbox'), 'messages/m1'), { reminderAt: 123 }));

  // Non-admins cannot change the workflow state
  await assertFails(updateDoc(doc(fs('s1'), 'messages/m1'), { solved: true }));
  await assertFails(updateDoc(doc(fs('onb'), 'messages/m1'), { reminderAt: Timestamp.now() }));
});

test('ex-core profiles: server-rendered public projection, CTO-only client writes, others blocked', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'ex_core_members/m1'), { name: 'Old', memberType: 'core', roleHistory: [{ startYear: 2026, endYear: 2027, role: 'CTO' }], displayOrder: 0 });
  });
  // Direct reads expose account links; public page projects fields server-side.
  await assertFails(getDoc(doc(fs(null), 'ex_core_members/m1')));
  await assertFails(getDocs(collection(fs('s1'), 'ex_core_members')));
  // All client writes go through /api/ex-core (Admin SDK). Direct writes are
  // CTO-only; students and ordinary admins are denied.
  await assertFails(updateDoc(doc(fs('s1'), 'ex_core_members/m1'), { name: 'Hacked' }));
  await assertFails(setDoc(doc(fs('s1'), 'ex_core_members/m2'), { name: 'S' }));
  await assertFails(updateDoc(doc(fs('act'), 'ex_core_members/m1'), { name: 'Hacked' }));
  await assertFails(deleteDoc(doc(fs('act'), 'ex_core_members/m1')));
  await assertSucceeds(setDoc(doc(fs('cto'), 'ex_core_members/m2'), { name: 'CTO made me', memberType: 'activator', roleHistory: [{ startYear: 2027, endYear: 2028, role: 'CTO' }], displayOrder: 0 }));
  await assertSucceeds(updateDoc(doc(fs('cto'), 'ex_core_members/m1'), { name: 'Old' }));
  await assertSucceeds(deleteDoc(doc(fs('cto'), 'ex_core_members/m2')));
});

test('image stash index: admins read, clients never write', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'image_assets/a1'), { filename: 'photo.jpg', url: '/api/images/a1' });
  });
  // Admins can browse the stash; students, pending and Ex-Core cannot.
  await assertSucceeds(getDoc(doc(fs('lead'), 'image_assets/a1')));
  await assertSucceeds(getDocs(collection(fs('cto'), 'image_assets')));
  await assertFails(getDoc(doc(fs('s1'), 'image_assets/a1')));
  await assertFails(getDocs(collection(fs('pend'), 'image_assets')));
  await assertFails(getDocs(collection(fs('excore'), 'image_assets')));
  await assertFails(getDoc(doc(fs(null), 'image_assets/a1')));
  // Every write goes through /api/admin/images (Admin SDK).
  await assertFails(setDoc(doc(fs('act'), 'image_assets/a2'), { filename: 'x', url: 'y' }));
  await assertFails(updateDoc(doc(fs('act'), 'image_assets/a1'), { filename: 'hacked' }));
  await assertFails(deleteDoc(doc(fs('cto'), 'image_assets/a1')));
});

test('forms: published public read, draft admin-only, no client writes', async () => {
  await assertSucceeds(getDoc(doc(fs(null), 'forms/f_pub')));
  await assertSucceeds(getDoc(doc(fs('s1'), 'forms/f_pub')));
  await assertFails(getDoc(doc(fs(null), 'forms/f_draft')));
  await assertFails(getDoc(doc(fs('s1'), 'forms/f_draft')));
  // Submissions contain personal data — admins only.
  await assertFails(getDoc(doc(fs('s1'), 'form_submissions/fp_stu')));
  await assertFails(getDocs(collection(fs('s1'), 'form_submissions')));
  await assertSucceeds(getDoc(doc(fs('lead'), 'form_submissions/fp_stu')));
  await assertSucceeds(getDoc(doc(fs('lead'), 'forms/f_draft')));
  // Every write goes through the server API (Admin SDK) — clients are denied.
  await assertFails(setDoc(doc(fs('cto'), 'forms/f_new'), { title: 'X', status: 'draft' }));
  await assertFails(updateDoc(doc(fs('cto'), 'forms/f_pub'), { status: 'closed' }));
  await assertFails(deleteDoc(doc(fs('cto'), 'forms/f_pub')));
  await assertFails(setDoc(doc(fs('s1'), 'form_submissions/x1'), { answers: {} }));
});

test('missing profile or role, absent permissions and malformed grants fail closed', async () => {
  for (const uid of ['no-profile', 'unknown', 'legacy', 'malformed', 'empty']) {
    await assertFails(uploadBytes(ref(st(uid), `gallery/denied-${uid}.png`), png, { contentType: 'image/png' }));
  }
  await assertSucceeds(uploadBytes(ref(st('media'), 'gallery/granted.png'), png, { contentType: 'image/png' }));
});

test('storage writes are admin-only except own avatar', async () => {
  await assertFails(uploadBytes(ref(st('s1'), 'events/x.png'), png, { contentType: 'image/png' }));
  await assertFails(uploadBytes(ref(st('s1'), 'gallery/e1/x.png'), png, { contentType: 'image/png' }));
  await assertFails(uploadBytes(ref(st('pend'), 'team_profiles/x.png'), png, { contentType: 'image/png' }));
  await assertSucceeds(uploadBytes(ref(st('lead'), 'events/x.png'), png, { contentType: 'image/png' }));
  await assertFails(uploadBytes(ref(st('onb'), 'team_profiles/x.png'), png, { contentType: 'image/png' }));
  await assertFails(uploadBytes(ref(st('lead'), 'events/x.pdf'), png, { contentType: 'application/pdf' }));
  await assertFails(deleteObject(ref(st('s1'), 'events/existing.png')));
  await assertSucceeds(deleteObject(ref(st('lead'), 'events/existing.png')));
  await assertSucceeds(uploadBytes(ref(st('s1'), 'avatars/s1/a.png'), png, { contentType: 'image/png' }));
  await assertFails(uploadBytes(ref(st('s1'), 'avatars/s2/a.png'), png, { contentType: 'image/png' }));
});
for (const uid of ['suspended', 'suspended-cto', 'legacy-cto', 'expired', 'future', 'invalid', 'legacy', 'malformed', 'unknown', 'empty', 'onb', 'act', 'excore', 'excore-legacy']) {
  test(`${uid}: no privileged Firestore or Storage access`, async () => {
    const db = fs(uid);
    await assertFails(updateDoc(doc(db, 'events/e1'), { title: 'Not allowed' }));
    await assertFails(getDoc(doc(db, 'event_secrets/e1')));
    await assertFails(getDoc(doc(db, 'attendance_sessions/a1')));
    await assertFails(getDocs(collection(db, 'form_submissions')));
    await assertFails(getDocs(collection(db, 'admins')));
    await assertFails(getDocs(collection(db, 'audit_logs')));
    await assertFails(getDoc(doc(db, 'settings/birthday_emails')));
    await assertFails(uploadBytes(ref(st(uid), `events/${uid}.png`), png, { contentType: 'image/png' }));
  });
}

test('no direct student identity or verification forgery', async () => {
  const db = env.authenticatedContext('student', { email: 'student@av.students.amrita.edu', auth_time: Math.floor(Date.now() / 1000) }).firestore();
  const me = doc(db, 'users/student');
  const data = { uid: 'student', email: 'student@av.students.amrita.edu', isVerified: false, createdAt: serverTimestamp() };
  await assertFails(setDoc(me, { ...data, email: 'not-me@av.students.amrita.edu' }));
  await assertFails(setDoc(me, { ...data, isVerified: true }));
  await assertFails(setDoc(me, { ...data, uid: 'cto' }));
  await assertFails(setDoc(me, { ...data, role: 'CTO' }));
  await assertSucceeds(setDoc(me, data));
  await assertFails(updateDoc(me, { isVerified: true }));
  await assertFails(updateDoc(me, { uid: 'cto' }));
  await assertFails(updateDoc(me, { createdAt: serverTimestamp() }));
  await assertFails(updateDoc(me, { displayName: { injected: true } }));
  await assertSucceeds(updateDoc(me, { displayName: 'Example', class: 'CS', section: 'A', mobile: '1234567890', dob: '2001-01-01' }));
  await assertFails(updateDoc(doc(fs('reader'), 'users/student'), { displayName: 'Not allowed' }));

  // Personal emails and pending admin applicants cannot create student profiles.
  const personal = env.authenticatedContext('personal-stu', { email: 'personal@gmail.com', email_verified: true, auth_time: Math.floor(Date.now() / 1000) }).firestore();
  await assertFails(setDoc(doc(personal, 'users/personal-stu'), { uid: 'personal-stu', email: 'personal@gmail.com', isVerified: false, createdAt: serverTimestamp() }));
  const pendingCollege = env.authenticatedContext('pend-college', { email: 'pend.college@av.students.amrita.edu', email_verified: true, auth_time: Math.floor(Date.now() / 1000) }).firestore();
  await assertSucceeds(setDoc(doc(pendingCollege, 'admins/pend-college'), { uid: 'pend-college', email: 'pend.college@av.students.amrita.edu', role: 'pending', createdAt: serverTimestamp() }));
  await assertFails(setDoc(doc(pendingCollege, 'users/pend-college'), { uid: 'pend-college', email: 'pend.college@av.students.amrita.edu', isVerified: false, createdAt: serverTimestamp() }));
  // Existing student accounts cannot self-create an admin request on the same UID.
  await assertFails(setDoc(doc(db, 'admins/student'), { uid: 'student', email: 'student@av.students.amrita.edu', role: 'pending', createdAt: serverTimestamp() }));
});

test('private by default: settings, attendance, messages and non-public files', async () => {
  const db = fs('s1');
  await assertFails(getDocs(collection(db, 'settings')));
  await assertSucceeds(getDoc(doc(db, 'settings/onboarding_config')));
  await assertFails(getDoc(doc(db, 'settings/birthday_emails')));
  await assertFails(getDoc(doc(db, 'attendance_sessions/a1')));
  await assertFails(getDoc(doc(fs('s2'), 'invitations/e1_s3')));
  await assertFails(getDocs(collection(fs('lead'), 'messages')));
  await assertFails(getDocs(collection(fs('lead'), 'users')));
  await assertFails(addDoc(collection(db, 'messages'), { name: 'n', email: 'e@x', subject: 's', message: 'm', solved: true, timestamp: serverTimestamp() }));
  await assertFails(getMetadata(ref(st(null), 'internal/secret.txt')));
  await assertFails(listAll(ref(st(null), 'events')));
  await assertFails(uploadBytes(ref(st('s1'), 'avatars/s1/unsafe.svg'), png, { contentType: 'image/svg+xml' }));
  await assertFails(uploadBytes(ref(st('lead'), 'events/empty.png'), new Uint8Array(), { contentType: 'image/png' }));
  await assertSucceeds(uploadBytes(ref(st('cto'), 'resources/doc.pdf'), png, { contentType: 'application/pdf' }));
  await assertSucceeds(getMetadata(ref(st(null), 'resources/doc.pdf')));
  });

test('server timestamps and token-bound admin signups; only approved onboarding may activate', async () => {
  const me = fs('requester');
  const admin = doc(me, 'admins/requester');
  const pending = doc(me, 'pending_registrations/requester');
  const data = { uid: 'requester', email: 'requester@example.org', role: 'pending', createdAt: serverTimestamp() };
  await assertFails(setDoc(admin, { ...data, email: 'not-me@example.org' }));
  await assertFails(setDoc(admin, { ...data, uid: 'someone-else' }));
  await assertFails(setDoc(admin, { ...data, createdAt: Timestamp.fromMillis(1) }));
  await assertSucceeds(setDoc(admin, data));
  await assertFails(updateDoc(admin, { status: 'active' }));
  await assertFails(setDoc(pending, { email: 'not-me@example.org', requestedAt: serverTimestamp() }));
  await assertSucceeds(setDoc(pending, { email: data.email, requestedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(fs('suspended'), 'admins/suspended')));
  await assertFails(updateDoc(doc(fs('suspended'), 'admins/suspended'), { status: 'active' }));
  await assertFails(updateDoc(doc(fs('expired'), 'admins/expired'), { displayName: 'Expired' }));
  await assertFails(updateDoc(doc(fs('lead'), 'admins/lead'), { socials: { github: 'javascript:alert(1)' } }));
  await assertFails(updateDoc(doc(fs('lead'), 'admins/lead'), { socials: { secret: 'leak' } }));
  await assertSucceeds(updateDoc(doc(fs('lead'), 'admins/lead'), { socials: { github: 'https://example.org/test', linkedin: '', instagram: '' } }));
});

test('a permission cannot be repurposed across collections or storage prefixes', async () => {
  const db = fs('lead');
  await assertFails(setDoc(doc(db, 'resources/r1'), { title: 'Not allowed' }));
  await assertFails(setDoc(doc(db, 'gallery/g1'), { src: 'Not allowed' }));
  await assertFails(setDoc(doc(db, 'alumni/a1'), { name: 'Not allowed' }));
  await assertFails(setDoc(doc(db, 'settings/onboarding_config'), { classes: [], sections: [] }));
  await assertFails(updateDoc(doc(db, 'events/e1'), { attendanceCode: '1234' }));
  await assertFails(setDoc(doc(db, 'attendance_records/arbitrary'), { userId: 's1' }));
  await assertFails(setDoc(doc(db, 'event_secrets/e1'), { code: 'arbitrary' }));
  await assertFails(setDoc(doc(db, 'attendance_sessions/arbitrary'), { eventId: 'e1', code: 'arbitrary' }));
  await assertFails(uploadBytes(ref(st('lead'), 'resources/other.png'), png, { contentType: 'image/png' }));
  await assertSucceeds(setDoc(doc(fs('media'), 'gallery/g1'), { src: '/example.png' }));
  await assertFails(deleteDoc(doc(db, 'gallery/g1')));
});

test('attendance can only be changed via the server, even for a complete batch', async () => {
  const db = fs('lead');
  await env.withSecurityRulesDisabled(ctx => setDoc(doc(ctx.firestore(), 'events/e2'), { title: 'E2' }));
  const session = doc(db, 'attendance_sessions/e2_1');
  const secret = doc(db, 'event_secrets/e2');
  const event = doc(db, 'events/e2');
  const start = writeBatch(db);
  start.set(session, { id: 'e2_1', eventId: 'e2', code: '9876', startedAt: Date.now(), endedAt: null });
  start.set(secret, { code: '9876', sessionId: 'e2_1', failures: {} });
  start.update(event, { attendanceStatus: 'active', attendanceSessionId: 'e2_1' });
  await assertFails(start.commit());
  await env.withSecurityRulesDisabled(async ctx=>{
    const db = ctx.firestore();
    await setDoc(doc(db,'attendance_sessions/e2_1'),{id:'e2_1',eventId:'e2',code:'9876',endedAt:null});
    await setDoc(doc(db,'event_secrets/e2'),{code:'9876',sessionId:'e2_1',failures:{}});
  });
  await assertSucceeds(getDoc(secret));
  await assertFails(getDoc(doc(fs('s1'), 'attendance_sessions/e2_1')));
  await assertFails(getDoc(doc(fs('s1'), 'event_secrets/e2')));
  const stop = writeBatch(db);
  stop.update(session, { endedAt: Date.now() });
  stop.delete(secret);
  stop.update(event, { attendanceStatus: 'ended', attendanceSessionId: null });
  await assertFails(stop.commit());
});

test('privileged Firebase access cannot outlive the eight-hour server login', async () => {
  const context = env.authenticatedContext('cto', { auth_time: Math.floor(Date.now() / 1000) - 8 * 3600 - 1 });
  await assertFails(getDocs(collection(context.firestore(), 'admins')));
  await assertFails(uploadBytes(ref(context.storage(), 'resources/stale.png'), png, { contentType: 'image/png' }));
});

test('student roll numbers and verification follow token identity, not arbitrary input', async () => {
  const account = env.authenticatedContext('verified', { email: 'av.sc.abc123@av.students.amrita.edu', email_verified: true });
  const me = doc(account.firestore(), 'users/verified');
  const profile = { uid: 'verified', email: 'av.sc.abc123@av.students.amrita.edu', createdAt: serverTimestamp(), isVerified: true };
  await assertFails(setDoc(me, { ...profile, rollNo: 'OTHER' }));
  await assertSucceeds(setDoc(me, { ...profile, rollNo: 'AV.SC.ABC123' }));
  await assertFails(updateDoc(me, { rollNo: 'OTHER' }));
  await assertFails(updateDoc(me, { email: 'other@av.students.amrita.edu' }));
});

test('only scoped managers can see private settings, submissions and role-linked data', async () => {
  const cto = fs('cto');
  await assertSucceeds(getDoc(doc(cto, 'settings/birthday_emails')));
  await assertSucceeds(updateDoc(doc(cto, 'settings/birthday_emails'), { automatic: true }));
  await assertFails(updateDoc(doc(cto, 'settings/birthday_emails'), { sentToday: {} }));
  await assertFails(setDoc(doc(cto, 'club_roles/MissingGrants'), { label: 'Missing' }));
  await assertFails(setDoc(doc(cto, 'club_roles/ExCoreMember'), { permissions: ['events.manage'] }));
  await assertFails(getDoc(doc(fs('media'), 'form_submissions/fp_stu')));
  await assertFails(getDocs(collection(fs('media'), 'pending_registrations')));
  await assertFails(getDocs(collection(fs('reader'), 'ex_core_members')));
  await assertFails(getDocs(collection(fs('s1'), 'event_images')));
  await assertFails(getDocs(collection(fs('s1'), 'resource_images')));
  await assertFails(getDocs(collection(fs('cto'), 'unrecognized')));
  await assertFails(getDoc(doc(fs('cto'), 'events/e1/secret/nested')));
});




test('maintenance: direct writes cannot replace CTO, erase profiles, forge plans or prune logs', async () => {
  const db = fs('cto');
  await assertFails(updateDoc(doc(db, 'admins/cto'), {role:'Mentor'}));
  await assertFails(deleteDoc(doc(db, 'admins/cto')));
  await assertFails(deleteDoc(doc(db, 'users/s1')));
  await assertFails(setDoc(doc(db, '_maintenance/plan'), {action:'transfer'}));
  await assertFails(getDocs(collection(db, '_profileArchive')));
  await assertFails(deleteDoc(doc(db, 'audit_logs/immutable')));
});

test('direct roster changes and private maintenance data stay off limits even to CTO clients', async () => {
  const db=fs('cto');
  for (const name of ['registrations/e1_s1','feedbacks/one','invitations/e1_s3','event_drafts/e1','_maintenance/plan']) {
    await assertFails(setDoc(doc(db,name),{status:'attended'}));
    await assertFails(deleteDoc(doc(db,name)));
  }
  await assertFails(getDoc(doc(db,'forms/f_pub/private/access')));
});

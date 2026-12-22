// Run against the disposable ReLU workspace with named Firestore rules loaded.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp as initializeAdmin } from 'firebase-admin/app';
import { getAuth as adminAuth } from 'firebase-admin/auth';
import { getFirestore as adminFirestore, Timestamp } from 'firebase-admin/firestore';
import { deleteApp, initializeApp } from 'firebase/app';
import { applyActionCode, connectAuthEmulator, createUserWithEmailAndPassword, getAuth, sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, getFirestore, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9197');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8197');
assert.equal(process.env.FIRESTORE_DATABASE_ID, 'demo-db');
const origin = process.env.TEST_DEV ? 'http://127.0.0.1:3423' : 'http://127.0.0.1:3422';
const projectId = 'demo-relu';
const admin = initializeAdmin({projectId});
const db = adminFirestore(admin, 'demo-db');
const clients = [];
const run = randomUUID().slice(0, 8);
const password = randomUUID() + 'Aa!';
const institution = 'av.students.amrita.edu';
const denied = error => error.code === 'permission-denied';
async function account(label, domain) {
    const email = `${label}-${run}@${domain}`;
    const app = initializeApp({projectId, apiKey:'demo-key'}, label);
    clients.push(app);
    const auth = getAuth(app);
    connectAuthEmulator(auth, 'http://127.0.0.1:9197', {disableWarnings:true});
    const store = getFirestore(app, 'demo-db');
    connectFirestoreEmulator(store, '127.0.0.1', 8197);
    const {user} = await createUserWithEmailAndPassword(auth, email, password);
    return {auth, store, email, uid:user.uid};
}
async function call(account, path, status, body, cookie) {
    const response = await fetch(origin + path, {method:body ? 'POST' : 'GET', redirect:'manual', headers:{
        'Content-Type':'application/json', 'X-ReLU-Session':'1', Origin:origin,
        Authorization:`Bearer ${await account.auth.currentUser.getIdToken()}`, ...(cookie && {Cookie:cookie}),
    }, body:body && JSON.stringify(body)});
    assert.equal(response.status, status, `Expected HTTP ${status} from ${path.startsWith('/api/') ? path : 'protected page'}`);
    return response;
}
async function session(account, expectedSuffix = '') {
    const res = await call(account, '/api/session', 200, {});
    const {destination} = await res.json();
    assert.equal(destination.endsWith('/onboarding'), !!expectedSuffix);
    const cookie = res.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=strict/i);
    return {destination, cookie:cookie.split(';')[0]};
}
const adminDoc = account => doc(account.store, 'admins', account.uid);
const studentDoc = account => doc(account.store, 'users', account.uid);
const studentData = account => ({uid:account.uid, email:account.email, isVerified:false, createdAt:serverTimestamp()});
async function verifyEmail(account) {
    await sendEmailVerification(account.auth.currentUser);
    const response = await fetch(`http://127.0.0.1:9197/emulator/v1/projects/${projectId}/oobCodes`);
    assert.equal(response.status, 200);
    const {oobCodes} = await response.json();
    const code = oobCodes.find(entry => entry.email === account.email && entry.requestType === 'VERIFY_EMAIL');
    assert.ok(code, 'Expected an emulator email verification code');
    await applyActionCode(account.auth, code.oobCode);
    const {user} = await signInWithEmailAndPassword(account.auth, account.email, password);
    assert.equal(user.emailVerified, true);
}
try {
    const cto = await account('cto', 'example.org');
    const collegeAdmin = await account('existing', institution);
    await db.doc('club_roles/Activator').set({label:'Activator', rank:99, permissions:[], limit:null});
    for (const [a, role] of [[cto, 'CTO'], [collegeAdmin, 'Activator']]) {
        await db.doc(`admins/${a.uid}`).set({uid:a.uid, email:a.email, role, status:'active', createdAt:Timestamp.now()});
        await adminAuth(admin).updateUser(a.uid, {emailVerified:true});
        await signInWithEmailAndPassword(a.auth, a.email, password);
        const {destination, cookie} = await session(a);
        await call(a, destination, 200, undefined, cookie);
    }
    const student = await account('student', institution);
    const outsider = await account('outsider', 'example.org');
    await assert.rejects(setDoc(studentDoc(outsider), studentData(outsider)), denied);
    await assert.rejects(setDoc(studentDoc(student), {...studentData(student), isVerified:true}), denied);
    await setDoc(studentDoc(student), studentData(student));
    await assert.rejects(setDoc(adminDoc(student), {uid:student.uid,email:student.email,role:'pending',createdAt:serverTimestamp()}), denied);
    await call(student, '/api/session', 404, {});
    await verifyEmail(student);
    await updateDoc(studentDoc(student), {isVerified:true});
    console.log('PASS personal and college existing admin sign-in, college-only student registration and verified-token enforcement');

    for (const [label, domain] of [['personal-applicant', 'example.org'], ['college-applicant', institution]]) {
        const a = await account(label, domain);
        await setDoc(adminDoc(a), {uid:a.uid, email:a.email, role:'pending', createdAt:serverTimestamp()});
        if (domain === institution) await setDoc(doc(a.store, 'pending_registrations', a.uid), {email:a.email,requestedAt:serverTimestamp()});
        await signInWithEmailAndPassword(a.auth, a.email, password);
        assert.equal((await getDoc(adminDoc(a))).data().role, 'pending');
        const pending = await session(a, '/onboarding');
        await call(a, pending.destination, 200, undefined, pending.cookie);
        await call(a, pending.destination.replace(/\/onboarding$/, ''), 404, undefined, pending.cookie);
        await assert.rejects(getDoc(doc(a.store, 'admins', cto.uid)), denied);
        await assert.rejects(setDoc(studentDoc(a), studentData(a)), denied);
        await assert.rejects(updateDoc(adminDoc(a), {status:'active'}), denied);
        const approve = {action:'approve', uid:a.uid};
        await call(a, '/api/admin/role', 403, approve);
        await call(collegeAdmin, '/api/admin/role', 403, approve);
        for (const clubRole of ['Activator', 'ExCoreMember']) await call(a, '/api/admin/onboarding/role', 403, {clubRole});
        await call(cto, '/api/admin/role', 409, approve);
        await verifyEmail(a);
        await call(cto, '/api/admin/role', 200, approve);
        await call(cto, '/api/admin/role', 409, approve);
        assert.equal((await getDoc(adminDoc(a))).data().status, 'onboarding');
        await updateDoc(adminDoc(a), {displayName:'Test Member', rollNo:'AV.SC.U4CSE26001', status:'active'});
        const approved = await session(a);
        await call(a, approved.destination, 200, undefined, approved.cookie);
        console.log(`PASS ${label}: request, status, isolation, verification, CTO approval, onboarding, dashboard`);
    }
} finally {
    await Promise.all(clients.map(deleteApp));
    await db.terminate();
}

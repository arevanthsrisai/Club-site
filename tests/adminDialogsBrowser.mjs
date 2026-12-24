// Browser regression; only the disposable demo-relu Auth / Firestore emulators.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, '127.0.0.1:9197');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8197');
const origin = process.env.TEST_DEV ? 'http://127.0.0.1:3423' : 'http://127.0.0.1:3422';
const app = initializeApp({ projectId: 'demo-relu' });
const db = getFirestore(app, 'demo-db');
const run = randomUUID();
const role = `dialog-${run}`;
const email = `${role}@example.org`;
const password = randomUUID() + '!aA';
const { uid } = await getAuth(app).createUser({ email, password, emailVerified: true });
await db.doc(`club_roles/${role}`).create({ label: 'Dialog QA', permissions: ['gallery.manage', 'forms.manage', 'messages.manage'], rank: 99 });
await db.doc(`admins/${uid}`).create({ uid, email, displayName: 'Dialog QA', role, status: 'active', createdAt: Timestamp.now() });
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
try {
    for (const width of [390, 1366]) {
        const id = randomUUID();
        const filename = `Dialog QA ${width}-${run}.png`;
        const ref = db.doc(`image_assets/${id}`);
        await ref.create({ filename, url: `/api/images/${id}`, key: null, provider: 'external', externalUrl: 'https://example.org/photo.png', createdAt: Timestamp.now() });
        // A committed replacement of an externally owned image has nothing to delete in B2.
        await ref.update({replacement:{phase:'cleanup', keys:[], rollback:false, preserved:true}});
        const formId = randomUUID();
        const title = `Typed confirmation ${width}-${run}`;
        await db.doc(`forms/${formId}`).create({ title, description: '', kind: 'survey', status: 'draft', submissionCount: 1, updatedAt: Timestamp.now(), fields: [] });
        const responseRef = db.doc(`form_submissions/${randomUUID()}`);
        await responseRef.create({formId});
        const msg = db.doc(`messages/${randomUUID()}`);
        const subject = `Dialog reminder ${width}-${run}`;
        await msg.create({name:'Fixture', email:'fixture@example.org', subject, message:'Local browser fixture', solved:false, timestamp:Timestamp.now()});
        const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: 'reduce' });
        const native = [];
        page.on('dialog', async dialog => { native.push(dialog.type()); await dialog.dismiss(); });
        await page.goto(`${origin}/auth/login`);
        await page.locator('input[type=email]').first().fill(email);
        await page.locator('input[type=password]').fill(password);
        await Promise.all([page.waitForURL(u => !u.pathname.startsWith('/auth/')), page.locator('button[type=submit]').first().click()]);
        const base = page.url().replace(/\/$/, '');
        await page.goto(`${base}/image-stash`);
        const trigger = page.getByRole('button', { name: `Delete ${filename}`, exact: true });
        const cleanup = trigger.locator('xpath=ancestor::li[1]').getByRole('button', {name:'Retry cleanup', exact:true});
        await cleanup.waitFor();
        assert.equal(await trigger.isEnabled(), false);
        const cleaned = page.waitForResponse(res => res.url().endsWith(`/api/admin/images/${id}/replace`) && res.request().method() === 'PATCH');
        await cleanup.click();
        assert.equal((await cleaned).status(), 200);
        assert.equal((await ref.get()).get('replacement'), undefined);
        await trigger.click();
        const dialog = page.getByRole('dialog', { name: 'Delete image', exact: true });
        await dialog.waitFor();
        assert.equal(await dialog.getByRole('button', { name: 'Cancel' }).evaluate(element => element === document.activeElement), true);
        await page.keyboard.press('Tab');
        assert.equal(await dialog.getByRole('button', { name: 'Delete image' }).evaluate(element => element === document.activeElement), true);
        const box = await dialog.locator('form').boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
        assert.ok((await ref.get()).exists);
        await trigger.click();
        const deleted = page.waitForResponse(response => response.url().endsWith(`/api/admin/images/${id}`) && response.request().method() === 'DELETE');
        await dialog.getByRole('button', { name: 'Delete image', exact: true }).click();
        assert.equal((await deleted).status(), 200);
        await trigger.waitFor({ state: 'hidden' });
        assert.equal((await ref.get()).exists, false);
        await page.goto(`${base}/forms`);
        await page.getByText(title, { exact: true }).waitFor();
        const row = page.getByText(title, { exact: true }).locator('xpath=ancestor::*[.//button[normalize-space()="Delete"]][1]');
        await row.getByRole('button', { name: 'Delete', exact: true }).click();
        const confirm = page.getByRole('dialog', { name: 'Delete form', exact: true });
        const remove = confirm.getByRole('button', { name: 'Delete form', exact: true });
        const typed = confirm.getByRole('textbox');
        await typed.fill(title.toLowerCase());
        assert.equal(await remove.isEnabled(), false);
        await typed.fill(title);
        assert.equal(await remove.isEnabled(), true);
        await confirm.getByRole('button', { name: 'Cancel' }).click();
        assert.ok((await db.doc(`forms/${formId}`).get()).exists);
        await row.getByRole('button', { name: 'Delete', exact: true }).click();
        await typed.fill(title);
        const formDelete = page.waitForResponse(res => res.url().endsWith('/api/admin/forms/delete'));
        await remove.click();
        assert.equal((await formDelete).status(), 200);
        assert.equal((await db.doc(`forms/${formId}`).get()).exists, false);
        assert.equal((await responseRef.get()).exists, false);
        await page.goto(`${base}/messages`);
        await page.getByRole('textbox', {name:'Search messages'}).fill(subject);
        await page.getByRole('button', {name:'Set follow-up reminder'}).click();
        const reminder = page.getByRole('dialog', {name:'Set follow-up reminder'});
        const hours = reminder.getByRole('textbox', {name:'Hours from now'});
        await hours.fill('-1');
        assert.equal(await reminder.getByRole('button', {name:'Set reminder'}).isEnabled(), false);
        await hours.fill('24');
        await reminder.getByRole('button', {name:'Set reminder'}).click();
        await page.getByRole('button', {name:'Edit reminder'}).waitFor();
        // A Firestore listener can show the local write before the emulator commits it.
        let savedReminder;
        for (let attempt = 0; attempt < 25 && !savedReminder; attempt++) {
            if (attempt) await delay(200);
            savedReminder = (await msg.get()).get('reminderAt');
        }
        assert.ok(savedReminder?.toMillis() > Date.now(), 'The reminder must persist to Firestore');
        assert.deepEqual(native, []);
        await page.close();
        console.log(`PASS ${width}px: keyboard/focus, cancellation, scoped Image Stash deletion, form/response cleanup, inbox reminder`);
    }
} finally {
    await browser.close();
}

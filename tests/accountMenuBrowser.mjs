// Run exclusively against the disposable demo workspace. No URL or token logging.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9197');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8197');
const app = initializeApp({projectId:'demo-relu'});
const db = getFirestore(app,'demo-db');
const origin = process.env.TEST_DEV ? 'http://127.0.0.1:3423' : 'http://127.0.0.1:3422';
const run = randomUUID().slice(0,8);
const now=Timestamp.now();
const testPassword=randomUUID()+'Aa!';
async function member(name,role) {
    const email=`${name}-${run}@example.org`;
    const {uid}=await getAuth(app).createUser({email,password:testPassword,emailVerified:true});
    const profile = {uid,email,createdAt:now,displayName:name};
    if(role) await db.doc(`admins/${uid}`).create({...profile,role,status:'active'});
    else await db.doc(`users/${uid}`).create({...profile,isVerified:true,class:'CSE',mobile:'0000000000',rollNo:name.toUpperCase()});
    return {uid,email};
}
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({channel:'chrome', headless:true,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const page = await browser.newPage({viewport:{width:1366,height:820}});
page.setDefaultTimeout(25000);
await page.addInitScript(() => localStorage.setItem('relu_cookie_consent','declined'));
const toggle = page.getByRole('button',{name:'Account options'});
const manage = page.getByRole('link',{name:'Manage Club', exact:true});
async function login(user) {
    await page.goto(origin+'/auth/login');
    await page.locator('#login-email').fill(user.email);
    await page.locator('#login-password').fill(testPassword);
    await page.locator('button[type=submit]').first().click();
    await page.waitForURL(url => !url.pathname.startsWith('/auth/'));
}
try {
    const admin = await member('menu','CTO');
    await page.goto(origin);
    await page.getByRole('link',{name:'Sign In',exact:true}).first().waitFor();
    assert.equal(await toggle.count(),0);
    assert.equal((await page.request.get(origin+'/api/session?access=1')).status(),404);
    await login(admin);
    await page.locator('#admin-content').waitFor();
    const address = page.url();
    for (const width of [1366,390]) {
        await page.setViewportSize({width,height:820});
        await page.goto(origin);
        await toggle.click();
        await manage.waitFor();
        assert.equal(await manage.getAttribute('href'),'/api/session');
        const box = await manage.boundingBox();
        assert.ok(box && box.x >= 0 && box.x + box.width <= width);
        await page.keyboard.press('Escape');
        await manage.waitFor({state:'hidden'});
        await toggle.press('Enter');
        await manage.click();
        await page.locator('#admin-content').waitFor();
        assert.ok(page.url() === address);
    }
    console.log('PASS guest, keyboard, desktop and mobile Manage Club');
    await page.goto(origin);
    await toggle.waitFor();
    await db.doc('admins/'+admin.uid).update({status:'suspended'});
    await toggle.click();
    await page.getByRole('link',{name:'Sign in again'}).waitFor();
    assert.equal(await manage.count(),0);
    assert.equal((await page.request.get(address)).status(),404);
    await page.locator('#account-options button').click();
    await page.getByRole('link',{name:'Sign In',exact:true}).first().waitFor();
    await login(await member('student',null));
    await page.goto(origin);
    await toggle.click();
    await page.locator('#account-options a[href="/profile"]').waitFor();
    assert.equal(await manage.count(),0);
    console.log('PASS suspended admin denied, student profile retained');
} finally {
    await browser.close();
    await db.terminate();
}

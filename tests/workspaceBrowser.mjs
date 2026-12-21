// Only against a disposable demo-relu project with Auth + Firestore emulators.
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
const cto=await member('browser','CTO');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
const dir=process.env.QA_SCREEN_DIR;
let failures=0;
const errs=[];p.on('pageerror',e=>errs.push(e.message.slice(0,112)));p.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,110))});
try {
await p.goto(origin+'/auth/login');await p.locator('input[type=email]').first().fill(cto.email);await p.locator('input[type=password]').fill(testPassword);await p.locator('button[type=submit]').first().click();
await p.waitForURL(u=>!u.pathname.startsWith('/auth/'),{timeout:15000});const base=p.url();
// Test the bookmark without printing the private destination or cookie values.
assert.ok(base.startsWith(origin + '/') && !base.startsWith(origin + '/admin'));
assert.equal((await p.request.get(origin + '/admin')).status(), 404);
assert.equal((await fetch(base, {redirect:'manual'})).status, 404);
const resume = await p.request.get(origin + '/api/session', {maxRedirects:0});
assert.equal(resume.status(), 303);
assert.ok(new URL(resume.headers().location, origin).href === base, 'session must resume the same workspace');
assert.ok((await p.context().cookies()).some(cookie => cookie.name === '__Host-relu-session' &&
    cookie.httpOnly && cookie.secure && cookie.sameSite === 'Strict'));
console.log('PASS staff login, private resume, secure cookie and guest/legacy denial');
const team=(await db.collection('events').where('title','==','Team integration').limit(1).get()).docs[0]?.id;
assert.ok(team, 'Run localWorkspace.mjs first to seed team registration and attendance');
for(const route of ['doomsday','','events','events/new','forms','forms/new','forms/registrations','students','admins','team','resources','gallery','messages','alumni','invitations','profile','settings','logs',...(team?['events/'+team+'/registrations','events/'+team+'/attendance']:[])]){
const res=await p.goto(base+'/'+route,{waitUntil:'domcontentloaded'});await p.locator('h1,h2').first().waitFor({timeout:12000});const over=[];
for (const width of [320,360,390,430,768,1024,1366,1920,2560]){await p.setViewportSize({width,height:900});const x=await p.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return document.documentElement.scrollWidth-innerWidth});if(x>0)over.push([width,x]);if(dir && [390,1366].includes(width)&&['doomsday','forms/new','events',''].includes(route))await p.screenshot({path:dir+'admin-'+(route.replace('/','-')||'home')+'-'+width+'.png',animations:'disabled'});}
if(over.length || !res.ok() || errs.length) failures++;
console.log(route||'dashboard',res.status(),over,'errors:',errs.length);
errs.length=0;
if(route==='events/new'){
    const selector = p.getByRole('combobox',{name:'Event type',exact:true});
    await selector.selectOption({label:'Hackathon'});
    assert.equal(await selector.inputValue(),'hackathon');
    const title = `Sprint ${run}`;
    await p.locator('#event-title').fill(title);
    if (dir) {
        for (const width of [390,1366]) {
            await p.setViewportSize({width,height:900});
            await selector.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
            await p.screenshot({path:dir+`admin-hackathon-${width}.png`,animations:'disabled'});
        }
    }
    const saved = p.waitForResponse(r => r.url() === origin+'/api/admin/events/create');
    await p.getByRole('button',{name:'Create Event',exact:true}).click();
    const response = await saved;
    assert.equal(response.status(),200);
    const {eventId} = await response.json();
    const draft = db.doc('event_drafts/'+eventId);
    assert.equal((await draft.get()).get('eventType'),'hackathon');
    await p.waitForURL(u=>u.pathname.endsWith('/events'));
    await p.goto(base+'/events/'+eventId);
    await selector.waitFor();
    assert.equal(await selector.inputValue(),'hackathon');
    await p.locator('#event-title').fill(title+' edited');
    const updated = p.waitForResponse(r => r.url() === origin+'/api/admin/events' && r.request().postDataJSON().action==='edit');
    await p.getByRole('button',{name:'Update Event',exact:true}).click();
    assert.equal((await updated).status(),200);
    await p.waitForURL(u=>u.pathname.endsWith('/events'));
    assert.equal((await draft.get()).get('eventType'),'hackathon');
    assert.equal((await draft.get()).get('title'),title+' edited');
    console.log('PASS Hackathon draft creation, reopening and editing');
}
if(route==='doomsday'){
await p.getByRole('button',{name:'Archive student profiles'}).click({timeout:4000});await p.getByRole('button',{name:'Preview impact'}).click();await p.getByRole('timer').waitFor({timeout:5000});assert.ok(await p.getByRole('button',{name:'Apply change'}).isDisabled());await p.getByRole('button',{name:'Cancel'}).click();console.log('PASS protected review and cancel');}
}
assert.equal(failures,0);
} finally{await browser.close();await db.terminate()}

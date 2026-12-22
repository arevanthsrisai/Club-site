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
    const email=role ? `${name}-${run}@gmail.com` : `${name}-${run}@av.students.amrita.edu`;
    const {uid}=await getAuth(app).createUser({email,password:testPassword,emailVerified:true});
    const profile = {uid,email,createdAt:now,displayName:name};
    if(role) await db.doc(`admins/${uid}`).create({...profile,role,status:'active'});
    else await db.doc(`users/${uid}`).create({...profile,isVerified:true,class:'CSE',mobile:'0000000000',rollNo:name.toUpperCase()});
    const response=await fetch('http://127.0.0.1:9197/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:testPassword,returnSecureToken:true})});
    const {idToken}=await response.json();assert.ok(idToken);
    const headers={'Content-Type':'application/json','X-ReLU-Session':'1',Origin:origin,Authorization:`Bearer ${idToken}`};
    return {uid,email,headers};
}
async function call(user,path,data,method='POST') {
    return fetch(origin+path,{method,headers:user.headers,body:data?JSON.stringify(data):undefined,redirect:'manual'});
}
async function expect(response,status) {
    if (response.status!==status) throw Error(`${new URL(response.url).pathname} expected ${status}, got ${response.status}: ${(await response.text()).slice(0,150)}`);
    return response;
}
async function start(user) {
    const res=await expect(await call(user,'/api/session'),200);
    user.headers.Cookie=res.headers.get('set-cookie').split(';')[0];
    const {destination}=await res.json();assert.ok(destination.startsWith('/')&&!destination.startsWith('/admin'));
    return destination;
}
await db.doc('club_roles/Activator').set({label:'Activator',rank:99,permissions:[],limit:null});
const [cto,limited,a,b]=await Promise.all([member('lead','CTO'),member('junior','Activator'),member('one'),member('two')]);
const page=await start(cto); await start(limited);
await expect(await call(a,'/api/session'),404);
await expect(await call(cto,'/admin',null,'GET'),404);
await expect(await fetch(origin+page+'/doomsday'),404);
await expect(await call(limited,page+'/doomsday',null,'GET'),404);
await expect(await call(cto,page+'/doomsday',null,'GET'),200);
console.log('PASS session gating, legacy path, restricted member, CTO');
// Exercise the same bearer token and workspace cookie through assignment, edits and revocation.
for (const section of ['admins','students','team','events','forms','image-stash','gallery','messages','logs','alumni','ex-core','settings','resources','invitations','profile']) {
    const response = await call(cto, `${page}/${section}`, null, 'GET');
    assert.equal(response.status, 200, section);
    await response.body?.cancel();
}
const accessPath = '/api/admin/role';
const scoped = {id:`Scoped_${run}`,label:'Scoped staff',rank:20,limit:null,permissions:['students.view']};
const students = '/api/admin/students';
await expect(await call(limited, students, null, 'GET'),403);
await expect(await call(cto,accessPath,{action:'save',role:{...scoped,permissions:['roles.manage']}}),400);
await expect(await call(cto,accessPath,{action:'save',role:scoped}),200);
await expect(await call(cto,accessPath,{action:'assign',uid:limited.uid,role:scoped.id}),200);
await expect(await call(limited,students,null,'GET'),200);
await expect(await call(limited,page+'/students',null,'GET'),200);
await expect(await call(limited,'/api/admin/roles/save',{action:'seed'}),403);
await expect(await call(cto,accessPath,{action:'save',role:{...scoped,permissions:['gallery.manage']}}),200);
await expect(await call(limited,students,null,'GET'),403);
await expect(await call(limited,page+'/students',null,'GET'),404);
await expect(await call(limited,page+'/image-stash',null,'GET'),200);
await expect(await call(cto,accessPath,{action:'assign',uid:limited.uid,role:'Activator'}),200);
await expect(await call(limited,page+'/image-stash',null,'GET'),404);
await expect(await call(cto,accessPath,{action:'delete',id:scoped.id}),200);
const direct = {email:`created-${run}@gmail.com`,password:testPassword,role:'Activator'};
await expect(await call(limited,'/api/admin/create-admin',direct),403);
await expect(await call(cto,'/api/admin/create-admin',{...direct,role:'CTO'}),400);
const createdAdmin = await (await expect(await call(cto,'/api/admin/create-admin',direct),200)).json();
await expect(await call(cto,`/api/admin/delete-admin?uid=${createdAdmin.uid}`,null,'DELETE'),200);
assert.equal((await db.doc(`admins/${createdAdmin.uid}`).get()).exists,false);
console.log('PASS CTO modules, account creation, role assignment and live grants without another sign-in');

const assetId = randomUUID();
const asset = db.doc(`image_assets/${assetId}`);
const stashPath = `/api/admin/images/${assetId}`;
await asset.create({ provider:'external', key:null, url:`/api/images/${assetId}` });
await expect(await call(a,stashPath,null,'DELETE'),401);
await expect(await call(limited,stashPath,null,'DELETE'),403);
await asset.update({replacement:{phase:'cleanup', keys:[], rollback:false, preserved:true}});
await expect(await call(limited,stashPath+'/replace',null,'PATCH'),403);
await expect(await call(cto,stashPath,null,'DELETE'),409);
await expect(await call(cto,stashPath+'/replace',null,'PATCH'),200);
assert.equal((await asset.get()).get('replacement'),undefined);
const draftRef = db.doc(`event_drafts/${randomUUID()}`);
await draftRef.create({ title:'Local image reference', image:`/api/images/${assetId}` });
assert.equal((await (await expect(await call(cto,stashPath,null,'DELETE'),409)).json()).code,'AssetInUse');
assert.ok((await asset.get()).exists);
await draftRef.delete();
assert.equal((await (await expect(await call(cto,stashPath,null,'DELETE'),200)).json()).storageDeleted,false);
assert.equal((await asset.get()).exists,false);
console.log('PASS Image Stash authorization, draft references and external index-only removal');
const maintenance='/api/admin/maintenance';
const review={step:'preview',action:'archive'};
await expect(await call(limited,maintenance,review),404);
await expect(await call({...cto,headers:{...cto.headers,Origin:'https://other.invalid'}},maintenance,review),403);
await expect(await call(cto,'/api/admin/role',{action:'assign',uid:limited.uid,role:'CTO'}),409);
await expect(await call(cto,'/api/admin/role',{action:'revoke',uid:cto.uid}),409);
await expect(await call(limited,'/api/admin/role',{action:'seed'}),403);
console.log('PASS cross-origin denial, privilege and last-CTO protection');
const plan=await (await expect(await call(cto,maintenance,review),200)).json();
const apply={step:'apply',id:plan.id,confirmation:plan.confirmation};
await expect(await call(cto,maintenance,{...apply,confirmation:'wrong'}),409);
await db.doc('users/'+plan.members[0]).update({updatedAt:now});
await expect(await call(cto,maintenance,apply),409);
for (const action of ['archive','restore']) {
    const p=await (await expect(await call(cto,maintenance,{step:'preview',action}),200)).json();
    const req={step:'apply',id:p.id,confirmation:p.confirmation};
    await expect(await call(cto,maintenance,req),200);
    await expect(await call(cto,maintenance,req),409);
    const id=p.members[0];
    assert.equal((await db.doc('users/'+id).get()).exists,action==='restore');
    assert.equal((await db.doc('_profileArchive/'+id).get()).exists,action==='archive');
}
console.log('PASS archive/restore, stale preview, confirmation, one-use replay');
const eventId='race-'+run;
await db.doc('events/'+eventId).create({id:eventId,title:'Local capacity test',registrationStatus:'open',status:'upcoming',maxParticipants:1,maxTeamSize:1,enableWaitlist:true,date:'2030-01-01',details:[],description:'Test event'});
const register=u=>call(u,'/api/registrations',{action:'register',eventId});
const rivals=await Promise.all([register(a),register(b)]);
for(const r of rivals) await expect(r,200);
const roster=await db.collection('registrations').where('eventId','==',eventId).get();
assert.deepEqual(roster.docs.map(d=>d.get('status')).sort(),['registered','waitlisted']);
assert.ok([400,409].includes((await register(a)).status));
console.log('PASS concurrent last-seat and duplicate registration');
const teamId='team-'+run;
await db.doc('events/'+teamId).create({id:teamId,title:'Team integration',registrationStatus:'open',status:'upcoming',maxParticipants:2,minTeamSize:2,maxTeamSize:2,requireApproval:true,date:'2030-01-01'});
const action=(user,action,data={})=>call(user,'/api/registrations',{action,eventId:teamId,...data});
const {registrationId}=await (await expect(await action(a,'register',{teamName:'Team One'}),200)).json();
await expect(await action(a,'invite',{targetUserId:b.uid}),200);
const invitations=await db.collection('invitations').where('eventId','==',teamId).get();
assert.equal(invitations.size,1);
const reply={invitationId:invitations.docs[0].id,response:'accepted'};
await expect(await action(a,'respond',reply),403);
await expect(await action(b,'respond',reply),200);
await expect(await action(b,'register',{teamName:'Duplicate'}),400);
await expect(await action(limited,'reviewRegistration',{registrationId,decision:'approve'}),403);
await expect(await action(cto,'reviewRegistration',{registrationId,decision:'approve'}),200);
const workflow=action=>call(cto,'/api/admin/events/workflow',{workflow:'attendance',action,eventId:teamId});
await expect(await workflow('restart'),200);
const secret=(await db.doc('event_secrets/'+teamId).get()).data();
const mark={targetUserId:b.uid,sessionId:secret.sessionId,decision:'present'};
await expect(await action(cto,'markAttendance',mark),200);
await expect(await action(cto,'markAttendance',mark),409);
await expect(await action(cto,'markAttendance',{...mark,decision:'absent'}),200);
await expect(await workflow('stop'),200);
await expect(await action(cto,'markAttendance',mark),400);
console.log('PASS team consent, team uniqueness, approval, manual attendance, duplicate and correction');
const form={title:'Local test',status:'published',allowMultiple:false,submissionLimit:1,fields:[{id:'name',type:'shortText',label:'Name',required:true}]};
const save='/api/admin/forms/save';
const {id}=await(await expect(await call(cto,save,{form}),200)).json();
const send=(user,requestId=randomUUID(),answers={name:'test'})=>call(user,'/api/forms/submit',{formId:id,answers,requestId,version:1});
await expect(await send(a,randomUUID(),{}),400);
const key=randomUUID();
const both=await Promise.all([send(a,key),send(a,key)]);
for(const res of both)await expect(res,200);
await expect(await send(b),409);
await expect(await call(limited,save,{form}),403);
await expect(await call(cto,save,{id,form:{...form,version:1,fields:[{...form.fields[0],label:'New name'}]}}),200);
const old=await db.doc(`form_submissions/${id}_${a.uid}`).get();
assert.equal(old.get('fieldSnapshot')[0].label,'Name');
assert.equal((await db.doc('forms/'+id).get()).get('submissionCount'),1);
console.log('PASS standalone form, validation, concurrent replay, cap, denial and field history');
await expect(await call(limited,'/api/admin/forms/export',{id,format:'csv'}),403);
await expect(await call(cto,'/api/admin/forms/review',{formId:id,ids:[old.id],status:'approved'}),200);
for(const format of ['csv','xlsx']) {
    const download=await expect(await call(cto,'/api/admin/forms/export',{id,format}),200);
    assert.ok((await download.arrayBuffer()).byteLength>10);
}
await db.doc('forms/'+id).update({status:'closed'});
await expect(await call(b,'/api/forms/submit',{formId:id,requestId:randomUUID(),version:2,answers:{name:'closed'}}),403);
console.log('PASS response review, export authorization, CSV/XLSX and closure');
const roleId='Review_'+run;
const roles='/api/admin/role';
const role={id:roleId,label:'Response reviewer',rank:80,limit:1,permissions:['forms.approve']};
await expect(await call(cto,roles,{action:'save',role}),200);
const reviewer=await member('reviewer',roleId);
await start(reviewer);
await expect(await call(reviewer,'/api/admin/forms/review',{formId:id,ids:[old.id],status:'rejected'}),200);
await expect(await call(reviewer,'/api/admin/forms/export',{id,format:'csv'}),403);
await expect(await call(reviewer,'/api/admin/forms/delete',{id}),403);
await expect(await call(cto,roles,{action:'delete',id:roleId}),409);
await expect(await call(cto,roles,{action:'revoke',uid:reviewer.uid}),200);
await expect(await call(reviewer,page,null,'GET'),404);
await expect(await call(cto,roles,{action:'delete',id:roleId}),200);
console.log('PASS custom reviewer, restricted export/delete, revocation, occupied role');
const event={title:'Lifecycle',eventType:'hackathon',date:'2030-01-01',status:'upcoming',registrationStatus:'closed',publication:'draft'};
const create='/api/admin/events/create';
await expect(await call(limited,create,{event}),403);
await expect(await call(cto,create,{event:{...event,eventType:'invalid'}}),400);
const created=await (await expect(await call(cto,create,{event}),200)).json();
const publish=(publication)=>call(cto,'/api/admin/events',{action:'edit',eventId:created.eventId,event:{...event,publication}});
for(const phase of ['draft','published','archived']) {
    if(phase!=='draft') await expect(await publish(phase),200);
    const collection = phase==='published' ? 'events' : 'event_drafts';
    assert.equal((await db.doc(`${collection}/${created.eventId}`).get()).get('eventType'),'hackathon');
    assert.equal((await db.doc('events/'+created.eventId).get()).exists,phase==='published');
    assert.equal((await db.doc('event_drafts/'+created.eventId).get()).exists,phase!=='published');
    // Check the guest response itself, without running Firebase in a browser.
    const sentinel = 'private-' + run;
    if (phase === 'published') await db.doc('events/'+created.eventId).update({internalNote:sentinel});
    const guest = await fetch(`${origin}/events/${created.eventId}`);
    const html = await guest.text();
    assert.ok(!html.includes(sentinel));
    if (phase === 'published') {
        assert.equal(guest.status,200);
        assert.match(html, /class="type-chip[^"<>]*">Hackathon<\/span>/);
    } else {
        assert.ok(!html.includes('Lifecycle') && !html.includes('type-chip'));
    }
}
await expect(await call(cto,'/api/admin/events',{action:'delete',eventId:created.eventId}),200);
for(const formId of [created.registrationFormId,created.feedbackFormId]) await expect(await call(cto,'/api/admin/forms/delete',{id:formId}),200);
// Prime the schedule, insert a uniquely earliest fixture, then remove it.
// A settled cached result would hide the insertion or expose a deleted event.
await fetch(origin+'/api/events/next');
const first = db.collection('events').doc();
try {
    await first.create({ title:'Schedule refresh', status:'ongoing', date:'2000-01-01', startsAt:1, publication:'published' });
    assert.equal((await (await fetch(origin+'/api/events/next')).json()).id, first.id);
} finally {
    await first.delete();
}
const nextResponse = await fetch(origin+'/api/events/next');
assert.equal(nextResponse.status,200);
const preview = await nextResponse.json();
assert.ok(preview && preview.id !== created.eventId && preview.id !== first.id);
assert.deepEqual(Object.keys(preview).sort(),['date','id','status','title','venue']);
console.log('PASS Hackathon validation, draft isolation, public HTML, archive, deletion and schedule projection');
await db.doc('admins/'+limited.uid).update({status:'suspended'});
await expect(await call(limited,page,null,'GET'),404);
await db.doc('admins/'+limited.uid).update({status:'active'});
const transfer=await(await expect(await call(cto,maintenance,{step:'preview',action:'transfer',email:limited.email}),200)).json();
await expect(await call(cto,maintenance,{step:'apply',id:transfer.id,confirmation:transfer.confirmation}),200);
assert.equal((await db.doc('admins/'+limited.uid).get()).get('role'),'CTO');
await expect(await call(cto,page+'/doomsday',null,'GET'),404);
await expect(await call(limited,page+'/doomsday',null,'GET'),200);
console.log('PASS suspended session and atomic CTO transfer');
await expect(await call(limited,'/api/session',null,'DELETE'),204);
await expect(await call(limited,page,null,'GET'),404);
console.log('PASS logout and rejected session replay');
await db.terminate();

// Only against a disposable demo-relu project with Auth + Firestore emulators.
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9197');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8197');
const app = initializeApp({projectId:'demo-relu'});
const db = getFirestore(app,'demo-db');
const origin = process.env.TEST_DEV ? 'http://127.0.0.1:3423' : 'http://127.0.0.1:3422';
const now=Timestamp.now();
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
const p=await browser.newPage({viewport:{width:320,height:800},reducedMotion:'reduce'});
p.setDefaultTimeout(12000);
try {
    const form=db.collection('forms').doc();
    await form.create({title:'Retry test',status:'published',version:1,allowMultiple:true,submissionCount:0,updatedAt:now,
        fields:[{id:'name',type:'shortText',label:'Preferred name',required:true}]});
    await p.goto(origin+'/forms/'+form.id);
    const name=p.getByRole('textbox',{name:/Preferred name/});
    await name.fill('Retry example');
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
    const ids=[];
    await p.route('**/api/forms/submit',async route=>{
        ids.push(route.request().postDataJSON().requestId);
        if(ids.length>1) return route.continue();
        // Deliver to the actual server, then simulate loss of its successful reply.
        const res=await route.fetch();
        assert.equal(res.status(),200);
        await route.abort('connectionfailed');
    });
    const submit=p.getByRole('button',{name:'Submit response',exact:true});
    await submit.click();
    await p.getByText(/Something went wrong|try again|failed to fetch/i).first().waitFor();
    assert.equal(await name.inputValue(),'Retry example');
    await submit.click();
    await p.getByRole('heading',{name:'Response received!'}).waitFor();
    assert.equal(ids.length,2);
    assert.ok(ids[0] && ids[0]===ids[1]);
    assert.equal((await form.get()).get('submissionCount'),1);
    assert.equal((await db.collection('form_submissions').where('formId','==',form.id).get()).size,1);
    console.log('PASS 320px response loss, retained answers, idempotent retry, one persisted response');
} finally {await browser.close();await db.terminate();}

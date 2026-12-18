import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import * as domain from '../src/lib/forms.ts';
import {accountScope} from '../src/lib/accessPolicy.ts';
import {createRequire} from 'node:module';

// Exercise the route without credentials, Firestore or network access. Serialize commits
// like a pessimistic transaction; a stale pre-transaction read cannot see a concurrent close.
function harness(settings={}) {
    const form = {status:'published',fields:[{id:'name',type:'shortText',label:'Original',required:true}],submissionCount:0,version:1,allowMultiple:false,...settings};
    const data = new Map([['forms/f',form]]);
    let queue = Promise.resolve();
    function collection(path) {
        return {doc:(id='new')=>({path:`${path}/${id}`,id,collection:k=>collection(`${path}/${id}/${k}`)}),
            where:(k,op,v)=>query(path,[[k,v]])};
    }
    function query(path, filters){ return {where:(k,op,v)=>query(path,[...filters,[k,v]]),limit:()=>({filters,path})}; }
    const db={collection,runTransaction:fn=>{
        const writes=[];
        const result=queue.then(async()=>{
            const res=await fn({
                get:async ref=>{
                    if(ref.filters){const docs=[...data].filter(([key,d])=>key.startsWith(ref.path+'/')&&ref.filters.every(([k,v])=>d[k]===v));return {empty:!docs.length,docs};}
                    const row=data.get(ref.path);return {exists:!!row,data:()=>row,id:ref.id};
                },
                create:(ref,obj)=>{assert.ok(!data.has(ref.path));writes.push([ref.path,obj]);},
                set:(ref,obj)=>writes.push([ref.path,obj]),
                update:(ref,obj)=>writes.push([ref.path,{...data.get(ref.path),...obj}]),
            });
            writes.forEach(([k,v])=>data.set(k,v));return res;
        });queue=result.catch(()=>{});return result;
    }};
    const mocks={'next/server':{NextResponse:Response},'@/lib/serverAuth':{verifyAuthToken:req=>req.uid?{uid:req.uid}:null},
        '@/lib/firebaseAdmin':{getAdminFirestore:()=>db},'@/lib/rateLimit':{checkRateLimit:async()=>({allowed:true})},
        '@/lib/forms':domain,'@/lib/accessPolicy':{accountScope},'firebase-admin/firestore':{Timestamp:{now:()=>new Date(),fromDate:v=>v}},
        '@/lib/serverAuthz':{getAdminContext:async req=>req.uid?{uid:req.uid,name:'Admin'}:null,hasPermission:c=>c.uid==='admin',unauthorized:()=>new Response(null,{status:401}),forbidden:()=>new Response(null,{status:403}),logServerActivity:async()=>{}}};
    const require=createRequire(import.meta.url);
    function load(route){const exports={};const src=readFileSync(`src/app/api/${route}/route.ts`,'utf8');
        const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
        Function('require','exports',js)(k=>mocks[k]??require(k),exports);return exports.POST;}
    const submit=load('forms/submit');
    const send=(uid,body={})=>submit({uid,headers:new Headers(),json:async()=>({formId:'f',version:1,answers:{name:'Sam'},requestId:'1234567890abcdef',...body})});
    return {data,send,load};
}

test('only one of two concurrent requests takes the final slot',async()=>{
    const {send,data}=harness({submissionLimit:1});
    const res=await Promise.all([send('a'),send('b')]);
    assert.deepEqual(res.map(x=>x.status).sort(),[200,409]);assert.equal(data.get('forms/f').submissionCount,1);
});
test('lost response or double-click replays safely; new duplicate rejected',async()=>{
    const {send,data}=harness();const first=await send('a');assert.equal(first.status,200);
    assert.equal((await (await send('a')).json()).submissionId,(await first.json()).submissionId);
    assert.equal((await send('a',{requestId:'1234567890abcde2'})).status,409);
    assert.equal(data.get('forms/f').submissionCount,1);
});
test('closing while pending, invalid answers, anonymous single entry and stale schema fail closed',async()=>{
    const {send,data}=harness();assert.equal((await send('a',{answers:{name:{}}})).status,400);
    assert.equal((await send(null)).status,401);assert.equal((await send('b',{version:0})).status,409);
    const pending=send('a');data.get('forms/f').status='closed';assert.equal((await pending).status,403);
    assert.equal(data.get('forms/f').submissionCount,0);
});

test('editing uses the original questions, checks ownership and does not consume capacity',async()=>{
    const {send,data}=harness({allowEditing:true,submissionLimit:1});
    const {submissionId}=await (await send('owner')).json();
    const updated={title:'Updated',version:1,fields:[{id:'new',type:'number',label:'Age',required:true}],status:'published',allowEditing:true,submissionLimit:1};
    data.set('forms/f',{...data.get('forms/f'),...updated,version:2});
    const body={editId:submissionId,version:2,requestId:'changed1234567890',answers:{name:'Updated'}};
    assert.equal((await send('stranger',body)).status,403);
    assert.equal((await send('owner',body)).status,200);
    assert.equal(data.get('form_submissions/'+submissionId).fieldSnapshot[0].label,'Original');
    assert.equal(data.get('forms/f').submissionCount,1);
});

test('response review rejects non-admins before database access',async()=>{
    const {load}=harness();
    const review=load('admin/forms/review');
    assert.equal((await review({})).status,401);
    assert.equal((await review({uid:'student'})).status,403);
});

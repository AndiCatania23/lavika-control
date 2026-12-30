import test from 'node:test';import assert from 'node:assert/strict';import {makeReadinessHandler} from './reply-readiness.mjs';
const id='11111111-1111-1111-1111-111111111111',owner='22222222-2222-2222-2222-222222222222',session='33333333-3333-3333-3333-333333333333';
const now=Date.now(),origin='https://control.fixture.invalid',url=origin+'/api/social/community/proposals/'+id+'/reply-readiness',at=now-30000;
function setup(override={},values={}){
 const b={id,account:'12345',media:'67890',target:'23456',digest:'a'.repeat(64),stable:'b'.repeat(64),expires:now+60000,publication:{count:1,platform:'instagram',status:'published',format:'feed_post',external_post_id:'67890',at}};
 const calls=[],counts={reserve:0,credential:0};const payload=[{user_id:'12345',username:'lavikasport'},{id:'67890',owner:{id:'12345'},media_type:'IMAGE',timestamp:new Date(at).toISOString()},{id:'23456',hidden:false,media:{id:'67890',media_product_type:'FEED'},timestamp:new Date(now-10000).toISOString()}];
 for(const [k,v] of Object.entries(values))payload[Number(k)]=v;
 const deps={now:()=>now,origin,enabled:()=>true,owner:async()=>({id:owner,session}),binding:async()=>b,dedicatedCredential:async()=>{counts.credential++;return 'synthetic-only';},reserve:async()=>{counts.reserve++;return true},cooldown:async()=>{},transport:async(u,init)=>{calls.push(String(u));assert.equal(init.method,'GET');assert.equal(init.headers.Authorization,'Bearer synthetic-only');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');assert(!String(u).includes('synthetic-only'));return Response.json(payload[calls.length-1]);},...override};
 const handler=makeReadinessHandler(deps);
 return {calls,counts,b,payload,handler,run:(init={})=>handler(new Request(url,{method:'POST',headers:{Origin:origin},...init}))};
}
test('exact explicit readiness only; 3 GET, no IDs exposed, no send',async()=>{const f=setup();const r=await f.run();assert.equal(r.status,200);assert.deepEqual(await r.json(),{code:'comment_read_capability_observed'});assert.equal(r.headers.get('Cache-Control'),'private, no-store');assert.equal(f.calls.length,3);assert.equal(f.counts.reserve,3);assert.deepEqual(f.calls.map(u=>new URL(u).pathname),['/v27.0/me','/v27.0/67890','/v27.0/23456'])});
test('default off, no credential/provider',async()=>{const f=setup({enabled:()=>false});assert.equal((await f.run()).status,503);assert.equal(f.counts.credential,0)});
test('GET/HEAD prefetch never triggers',async()=>{const f=setup();for(const method of ['GET','HEAD'])assert.equal((await f.run({method})).status,405);assert.equal(f.calls.length,0)});
test('wrong origin and request body denied',async()=>{const f=setup();assert.equal((await f.run({headers:{Origin:'https://other.invalid'}})).status,400);assert.equal((await f.run({body:'{}'})).status,400);assert.equal(f.calls.length,0)});
test('owner denied',async()=>{const f=setup({owner:async()=>null});assert.equal((await f.run()).status,403);assert.equal(f.counts.credential,0)});
test('unproven published origin denied before token',async()=>{const f=setup();f.b.publication.count=2;assert.equal((await f.run()).status,404);assert.equal(f.counts.credential,0)});
test('exact identity mismatch stops',async()=>{const f=setup({},{0:{user_id:'33333',username:'lavikasport'}});assert.equal((await f.run()).status,403);assert.equal(f.calls.length,1)});
test('dashboard example singleton identity wrapper accepted',async()=>{const f=setup({},{0:{data:[{user_id:'12345',username:'lavikasport'}]}});assert.equal((await f.run()).status,200)});
for(const [label,patch] of Object.entries({hidden:{hidden:true},nested:{parent_id:'99999'},missingHidden:{hidden:undefined},ad:{media:{id:'67890',media_product_type:'AD'}},otherMedia:{media:{id:'88888'}},wrongTarget:{id:'99999'}})){
 test(label,async()=>{const f=setup();Object.assign(f.payload[2],patch);assert.equal((await f.run()).status,404);assert.equal(f.calls.length,3)});
}
test('comment product omitted: exact own static media still checked',async()=>{const f=setup();delete f.payload[2].media.media_product_type;assert.equal((await f.run()).status,200)});
test('foreign creator or video denied',async()=>{for(const patch of [{owner:{id:'55555'}},{media_type:'VIDEO'},{owner:undefined}]){const f=setup();Object.assign(f.payload[1],patch);assert.equal((await f.run()).status,404);assert.equal(f.calls.length,2)}});
test('shared budget denial before provider call',async()=>{let n=0;const f=setup({reserve:async()=>++n===1});assert.equal((await f.run()).status,503);assert.equal(f.calls.length,1)});
test('authorization revocation late suppresses success',async()=>{let n=0;const f=setup({owner:async()=>++n<5?{id:owner,session}:null});assert.equal((await f.run()).status,503);assert.equal(f.calls.length,3)});
test('binding digest mutation blocks before next call',async()=>{const f=setup();let n=0;const b={...f.b};const handler=makeReadinessHandler({origin,now:()=>now,enabled:()=>true,owner:async()=>({id:owner,session}),binding:async()=>++n<=1?b:{...b,digest:'c'.repeat(64)},dedicatedCredential:async()=> 'synthetic-only',reserve:async()=>true,transport:async()=>{throw Error('must not fetch')},cooldown:async()=>{}});assert.equal((await handler(new Request(url,{method:'POST',headers:{Origin:origin}}))).status,503)});

test('provider 400 rate codes use cooldown and never access target',async()=>{for(const code of [4,17,32,613,80001,80006]){let called=0,cool=0;const f=setup({transport:async()=>{called++;return Response.json({error:{code}},{status:400})},cooldown:async(ms)=>{assert(ms>=60000);cool++}});assert.equal((await f.run()).status,503);assert.equal(called,1);assert.equal(cool,1)}});

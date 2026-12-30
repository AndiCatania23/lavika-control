import {test} from 'node:test';import assert from 'node:assert/strict';import {makeInstagramInboxTransport} from './instagram-login-inbox';
const opts={token:'dummy_test_token',igId:'123',username:'lavikasport',pageId:'456',reserve:async()=>true};const q={platform:'instagram',fields:'id,updated_time',limit:'20'};
test('only fixed account inbox; exact host, no token in URL or metadata leakage',async()=>{let calls:string[]=[];let request:typeof fetch=async(u,i)=>{const url=String(u);calls.push(url);assert(!url.includes(opts.token));assert.equal(i?.method,'GET');assert.equal((i?.headers as Record<string,string>).Authorization,'Bearer '+opts.token);assert.equal(i?.redirect,'error');return calls.length===1?Response.json({id:'scoped',user_id:'123',username:'lavikasport'}):Response.json({data:[{id:'thread',updated_time:'2026-12-30',message:'PRIVATE',participants:['private']}]})};const t=makeInstagramInboxTransport({...opts,request});const r=await t('/456/conversations',q);assert.equal(r.status,200);assert.deepEqual(r.data,[{id:'thread',updated_time:'2026-12-30'}]);assert.equal(calls.length,2);assert(calls.every(c=>c.startsWith('https://graph.instagram.com/v27.0/')));assert.equal((await t('/123/conversations',q)).status,403);assert.equal((await t('/456/conversations',{...q,fields:'message'})).status,403);assert.equal((await t('/456/conversations',{...q,platform:'messenger'})).status,403);assert.equal(calls.length,2)});
test('wrong account fail-closed before inbox',async()=>{let count=0;const t=makeInstagramInboxTransport({...opts,request:async()=>{count++;return Response.json({id:'wrong',username:'lavikasport'})}});assert.equal((await t('/456/conversations',q)).status,403);assert.equal(count,1)});
test('identity revoked, no fallback or subsequent inbox',async()=>{let count=0;const t=makeInstagramInboxTransport({...opts,request:async()=>{count++;return Response.json({error:{code:190}},{status:401})}});assert.equal((await t('/456/conversations',q)).status,401);assert.equal(count,1)});
test('distributed budget denied = zero network',async()=>{let count=0;const t=makeInstagramInboxTransport({...opts,reserve:async()=>false,request:async()=>{count++;return Response.json({})}});assert.equal((await t('/456/conversations',q)).status,429);assert.equal(count,0)});
const msgQ={fields:'id,created_time,message',limit:'20'};
const threadData={id:'thread',messages:{data:[{id:'mOld',created_time:'2026-12-29T10:00:00Z'},{id:'mNew_abc=',created_time:'2026-12-30T10:00:00Z',message:'DO_NOT_LEAK',from:{name:'PRIVATE'}}]}};
test('DM metadata strips bodies; detail reads only newest message by ID and strips participants',async()=>{
 const calls:URL[]=[];let reserves=0;
 const t=makeInstagramInboxTransport({...opts,reserve:async()=>{reserves++;return true},request:async(u,i)=>{
  const a=new URL(String(u));calls.push(a);assert.equal(a.origin,'https://graph.instagram.com');assert.equal(i?.method,'GET');assert.equal(i?.cache,'no-store');
  assert(!a.href.includes(opts.token));
  if(a.pathname.endsWith('/me'))return Response.json({user_id:'123',username:'lavikasport'});
  if(a.pathname.endsWith('/thread')){assert.equal(a.searchParams.get('fields'),'messages');return Response.json(threadData)}
  assert.equal(decodeURIComponent(a.pathname.split('/').at(-1)!),'mNew_abc=');assert.equal(a.searchParams.get('fields'),'id,created_time,message');
  return Response.json({id:'mNew_abc=',message:'synthetic only',from:{name:'PRIVATE'},to:{data:[{id:'PRIVATE'}]}});
 }});
 const meta=await t('/thread/messages',{...msgQ,fields:'id,created_time'},'igMessages');assert.equal(meta.status,200);assert.equal(meta.data?.length,2);assert(!JSON.stringify(meta).includes('DO_NOT_LEAK'));assert.equal(calls.length,2);
 const detail=await t('/thread/messages',msgQ,'igMessages');assert.equal(detail.status,200);assert.deepEqual(detail.data,[{id:'mNew_abc=',created_time:'2026-12-30T10:00:00Z',message:'synthetic only'}]);assert.equal(calls.length,5);assert.equal(reserves,3);assert(!JSON.stringify(detail).includes('PRIVATE'));
});
test('DM requires operation, no query injection/cursor/cross family, and provider thread identity',async()=>{
 let count=0;const t=makeInstagramInboxTransport({...opts,request:async()=>{count++;return count===1?Response.json({user_id:'123',username:'lavikasport'}):Response.json({...threadData,id:'otherThread'})}});
 assert.equal((await t('/thread/messages',msgQ)).status,403);
 assert.equal((await t('/thread/messages',msgQ,'fbMessages')).status,403);
 assert.equal((await t('/thread/messages',{...msgQ,after:'bad'},'igMessages')).status,403);
 assert.equal((await t('/thread/messages',{...msgQ,fields:'from,to,message'},'igMessages')).status,403);
 assert.equal((await t('/../messages',msgQ,'igMessages')).status,403);assert.equal(count,0);
 assert.equal((await t('/thread/messages',msgQ,'igMessages')).status,403);assert.equal(count,2);
});
test('third provider call budget denied: no body fetched',async()=>{let calls=0,reserve=0;const t=makeInstagramInboxTransport({...opts,reserve:async()=>++reserve===1,request:async()=>{calls++;return calls===1?Response.json({user_id:'123',username:'lavikasport'}):Response.json(threadData)}});assert.equal((await t('/thread/messages',msgQ,'igMessages')).status,429);assert.equal(calls,2)});
test('mismatched message ID discards private content',async()=>{let calls=0;const t=makeInstagramInboxTransport({...opts,request:async()=>{calls++;return calls===1?Response.json({user_id:'123',username:'lavikasport'}):calls===2?Response.json(threadData):Response.json({id:'foreign',message:'PRIVATE'})}});const r=await t('/thread/messages',msgQ,'igMessages');assert.deepEqual(r,{status:403});assert.equal(calls,3)});

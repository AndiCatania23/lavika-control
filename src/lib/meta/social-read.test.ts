import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyControlAdmin,requireControlAdmin} from './control-admin';
import {createSocialReader,GraphReply} from './social-read';
import {GET as readRoute} from '@/app/api/social/read/route';
import {GET as healthRoute} from '@/app/api/social/meta/test/route';
import {GET as summaryRoute} from '@/app/api/social/insights/summary/route';

const url='http://localhost/api/social/read';
const req=(query='',token?:string,method='GET')=>new Request(url+query,{method,headers:token?{Authorization:'Bearer '+token,'X-Role':'admin'}:{'X-Role':'admin'}});
const token='synthetic.verified.access-token-aaaaaaaaaaa';
test('server auth rejects missing/forged role',async()=>{
 let read=0;const be={identity:async()=>{read++;return null},isAdmin:async()=>true};
 assert.equal((await verifyControlAdmin(req(),be)).ok,false);assert.equal(read,0);
 const a=await verifyControlAdmin(req('',token),be);assert.deepEqual(a,{ok:false,status:401,code:'Sessione non valida'});assert.equal(read,1);
});
test('verified identity alone not admin, lookup service fail closed',async()=>{
 const b={identity:async()=>({id:'subject'}),isAdmin:async()=>false};assert.equal((await verifyControlAdmin(req('',token),b)).ok,false);
 assert.equal((await verifyControlAdmin(req('',token),{...b,isAdmin:async()=>{throw Error('offline')}})).ok,false);
 assert.deepEqual(await verifyControlAdmin(req('',token),{...b,isAdmin:async(id)=>id==='subject'}),{ok:true,id:'subject'});
});
test('actual Next route handlers reject unauthenticated GET before DB/Meta',async()=>{
 for(const route of [readRoute,healthRoute,summaryRoute]){
  const res=await route(req());assert.equal(res.status,401);assert.equal(res.headers.get('cache-control'),'private, no-store');
 }
 assert.equal((await requireControlAdmin(req('',token))).ok,false); // sterile environment has no DB credentials
});
function fixture(caps?:Set<string>){
 let now=0,mode='ok';const calls:{path:string;query:Record<string,string>}[]=[];
 const reader=createSocialReader({accounts:{ig:'igFixture',fb:'fbFixture'},scopes:new Set(['instagram_basic','instagram_manage_comments','instagram_manage_messages','pages_manage_metadata','pages_read_engagement','pages_read_user_content']),
 capabilities:caps??new Set(['igMedia','igComments','fbPosts','fbComments','igInbox','igMessages']),
 now:()=>now,transport:async(path,query):Promise<GraphReply>=>{
  calls.push({path,query});
  if(mode==='permission')return {status:403,errorCode:200};if(mode==='limit')return {status:429,retryAfterMs:120000};if(mode==='token')return {status:401,errorCode:190};
  const id=path.endsWith('/media')?'ownedMedia':path.endsWith('/published_posts')?'ownedPost':path.endsWith('/conversations')?'ownedThread':'commentFixture';
  return {status:200,data:[{id,created_time:'fixture',text:'private fixture',message:'private fixture',participants:['never']}],paging:{hasNext:true,after:'opaque_provider_cursor'}};
 }});
 return { reader,calls,advance:(ms:number)=>now+=ms,mode:(s:string)=>mode=s };
}
test('arbitrary/nonowned IDs, client account overrides, POST, unsupported capabilities fail closed',async()=>{
 const f=fixture();assert.equal((await f.reader.read('admin',req('?op=igComments&id=evil'))).status,403);
 assert.equal((await f.reader.read('admin',req('?op=igMedia&account=other'))).status,403);
 assert.equal((await f.reader.read('admin',req('?op=igMedia',undefined,'POST'))).status,405);
 assert.equal((await f.reader.read('admin',req('?op=fbInbox'))).code,'missing_scope');
 const g=fixture(new Set());assert.equal((await g.reader.read('admin',req('?op=igInbox'))).code,'capability_unverified');assert.equal(g.calls.length,0);assert.equal(f.calls.length,0);
});
test('own media listing establishes own-item guard; comment fields minimal and cursor scoped',async()=>{
 const f=fixture();const listing=await f.reader.read('admin',req('?op=igMedia'));assert.equal(listing.status,200);assert.equal(listing.data?.[0].id,'ownedMedia');
 assert.equal((await f.reader.read('second',req('?op=igComments&id=ownedMedia'))).status,403);
 const c=await f.reader.read('admin',req('?op=igComments&id=ownedMedia'));assert.equal(c.status,200);assert.equal(c.data?.[0].text,'private fixture');assert.ok(!('participants'in c.data![0]));
 assert.equal((await f.reader.read('second',req('?op=igMedia&cursor='+listing.cursor))).code,'cursor_invalid');
 const more=await f.reader.read('admin',req('?op=igMedia&cursor='+listing.cursor));assert.equal(more.status,200);assert.equal(f.calls[2].query.after,'opaque_provider_cursor');assert.equal(f.calls[2].path,'/igFixture/media');
 assert.equal((await f.reader.read('admin',req('?op=fbPosts'))).code,'backoff');f.advance(61000);assert.equal((await f.reader.read('admin',req('?op=fbPosts'))).status,200);
 const post=await f.reader.read('admin',req('?op=fbComments&id=ownedPost'));assert.equal(post.status,200);assert.equal(f.calls.at(-1)?.path,'/ownedPost/comments');
});
test('inbox listing no message body; explicit detail only and no participants',async()=>{
 const f=fixture();const i=await f.reader.read('admin',req('?op=igInbox'));assert.equal(i.status,200);assert.equal(f.calls[0].path,'/fbFixture/conversations');assert.equal(f.calls[0].query.platform,'instagram');assert.ok(!('text'in i.data![0]));
 const m=await f.reader.read('admin',req('?op=igMessages&id=ownedThread'));assert.equal(m.status,200);assert.ok(!('text'in m.data![0]));assert.equal(f.calls[1].query.fields,'id,created_time');
 const explicit=await f.reader.read('admin',req('?op=igMessages&id=ownedThread&detail=1'));assert.equal(explicit.data![0].text,'private fixture');assert.ok(!('participants'in explicit.data![0]));
});
test('provider permissions, bad token and throttle isolated; no auto-refresh',async()=>{
 const f=fixture();f.mode('permission');assert.equal((await f.reader.read('admin',req('?op=igMedia'))).code,'permissions');f.mode('token');assert.equal((await f.reader.read('admin',req('?op=fbPosts'))).code,'reauth_required');
 f.mode('limit');assert.equal((await f.reader.read('admin',req('?op=igInbox'))).code,'backoff');const before=f.calls.length;assert.equal((await f.reader.read('admin',req('?op=fbPosts'))).code,'backoff');assert.equal(f.calls.length,before);
 f.advance(120001);f.mode('ok');assert.equal((await f.reader.read('admin',req('?op=fbPosts'))).status,200);
});
test('durable guard unavailability blocks provider, no in-memory fallback',async()=>{
 let providerCalls=0;
 const r=createSocialReader({accounts:{ig:'igFixture',fb:'fbFixture'},scopes:new Set(['instagram_basic']),capabilities:new Set(['igMedia']),
 transport:async()=>{providerCalls++;return {status:200,data:[]}},
 guard:{ownership:async()=>false,remember:async()=>{},resolveCursor:async()=>null,issueCursor:async()=>null,claimBudget:async()=>{throw Error('RPC offline')},cooldown:async()=>{}}});
 assert.equal((await r.read('admin',req('?op=igMedia'))).code,'guard_unavailable');
 assert.equal(providerCalls,0);
 assert.equal((await r.read('admin',req('?op=toString'))).code,'unknown_operation');
});

test('canary only returns metadata and denies message detail, even with scopes',async()=>{
 const f=fixture();await f.reader.read('admin',req('?op=igMedia'),true);
 const comments=await f.reader.read('admin',req('?op=igComments&id=ownedMedia'),true);
 assert.equal(comments.status,200);assert.ok(!('text'in comments.data![0]));assert.equal(f.calls[1].query.fields,'id,timestamp');
 await f.reader.read('admin',req('?op=igInbox'),true);
 const m=await f.reader.read('admin',req('?op=igMessages&id=ownedThread&detail=1'),true);
 assert.equal(m.code,'canary_metadata_only');
});

test('DM ownership stays per principal; no detail before metadata listing',async()=>{
 const f=fixture();assert.equal((await f.reader.read('admin',req('?op=igMessages&id=ownedThread&detail=1'))).code,'ownership_unverified');
 assert.equal(f.calls.length,0);await f.reader.read('admin',req('?op=igInbox'));
 assert.equal((await f.reader.read('second',req('?op=igMessages&id=ownedThread&detail=1'))).code,'ownership_unverified');assert.equal(f.calls.length,1);
});

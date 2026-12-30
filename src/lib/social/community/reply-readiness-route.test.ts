import test from 'node:test';
import assert from 'node:assert/strict';
import {sha} from './protocol';
import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';
const owner='11111111-1111-4111-8111-111111111111',session='22222222-2222-4222-8222-222222222222',id='33333333-3333-4333-8333-333333333333',grant='44444444-4444-4444-8444-444444444444',variant='55555555-5555-4555-8555-555555555555';
const account=reviewedSocialRead.igId,media='1234567890',comment='2345678901',source='ig-media-v1:'+media,origin='https://control.fixture.invalid';
const path='/api/social/community/proposals/'+id+'/reply-readiness',at=Date.now()-30000;
const b64=(x:object)=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt=(sid:string|undefined=session)=>b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:owner,session_id:sid,role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+3600})+'.'+Buffer.from('fixture-signature').toString('base64url');
const token=jwt(),digest=sha(JSON.stringify([account,'reply',comment,source,'Synthetic reply']));
const makeRow=()=>({id,grant_id:grant,account,kind:'reply',target:comment,source_id:source,suggested_text:'Synthetic reply',body_digest:digest,state:'proposed',reviewer:null,created_at:new Date(at-10000).toISOString(),expires_at:new Date(at+3600000).toISOString(),community_accounts:{account,enabled:true,comment_proposal:true,like_proposal:true},community_agent_grants:{id:grant,account,actor:'matteo',enabled:true,expires_at:new Date(at+7200000).toISOString(),comment_proposal:true,like_proposal:true}});
test('actual readiness route server SDK; all network fixtures, no provider send',async t=>{
 const keys=['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','COMMUNITY_PROPOSALS_ENABLED','COMMUNITY_CONTEXT_ENABLED','COMMUNITY_REPLY_READINESS_ENABLED','COMMUNITY_REPLY_OWNER_ID','COMMUNITY_REPLY_CONTROL_ORIGIN','META_IG_COMMENT_REPLY_TOKEN'];
 const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:'https://fixture-supabase.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_only',COMMUNITY_PROPOSALS_ENABLED:'true',COMMUNITY_CONTEXT_ENABLED:'true',COMMUNITY_REPLY_READINESS_ENABLED:'true',COMMUNITY_REPLY_OWNER_ID:owner,COMMUNITY_REPLY_CONTROL_ORIGIN:origin,META_IG_COMMENT_REPLY_TOKEN:'fixture-dedicated'});
 const old=globalThis.fetch;
 let calls:string[]=[],graph:string[]=[],budget=0,cooldown=0,rowReads=0,mode='';
 const reset=()=>{calls=[];graph=[];budget=0;cooldown=0;rowReads=0;mode='';process.env.COMMUNITY_REPLY_READINESS_ENABLED='true'};
 globalThis.fetch=async(input,init)=>{
   const u=new URL(String(input instanceof Request?input.url:input));const headers=new Headers(init?.headers);const method=init?.method??'GET';
   calls.push(u.origin+u.pathname);
   if(u.origin==='https://fixture-supabase.invalid'){
     if(u.pathname==='/auth/v1/user')return Response.json({id:owner,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}});
     if(u.pathname==='/rest/v1/dev_admins')return Response.json(mode==='role-denied'?null:{user_id:owner});
     if(u.pathname.endsWith('/rpc/social_agent_verified'))return Response.json(['igMedia','igComments']);
     if(u.pathname==='/rest/v1/community_proposals'){
       rowReads++;assert.equal(u.searchParams.get('id'),'eq.'+id);assert.equal(u.searchParams.get('kind'),'eq.reply');assert.equal(u.searchParams.get('account'),'eq.'+account);
       return Response.json([mode==='tampered'?{...makeRow(),body_digest:'f'.repeat(64)}:makeRow()]);
     }
     if(u.pathname==='/rest/v1/social_variants'){
       assert.equal(u.searchParams.get('external_post_id'),'eq.'+media);
       const v={id:variant,platform:'instagram',format:'feed_post',status:'published',external_post_id:media,published_at:new Date(at).toISOString()};
       return Response.json(mode==='duplicate'?[v,v]:[v]);
     }
     if(u.pathname.endsWith('/rpc/social_read_claim_budget')){budget++;const b=JSON.parse(String(init?.body));assert.equal(b.p_key,sha('lavika-social-read-v1|'+reviewedSocialRead.pageId));return Response.json(true);}
     if(u.pathname.endsWith('/rpc/social_read_cooldown')){cooldown++;return Response.json(true);}
     throw Error('unexpected database operation');
   }
   if(u.origin==='https://graph.instagram.com'){
     graph.push(u.pathname);assert.equal(method,'GET');assert.equal(headers.get('Authorization'),'Bearer fixture-dedicated');assert.equal(u.searchParams.has('access_token'),false);assert.equal(init?.redirect,'error');
     if(mode==='rate')return Response.json({error:{code:613}},{status:400});
     if(u.pathname==='/v27.0/me')return Response.json({user_id:account,username:'lavikasport'});
     if(u.pathname==='/v27.0/'+media)return Response.json({id:media,owner:{id:mode==='foreign'?'9999999':account},media_type:'IMAGE',timestamp:new Date(at).toISOString()});
     if(u.pathname==='/v27.0/'+comment)return Response.json({id:comment,hidden:false,media:{id:media},timestamp:new Date(at+10000).toISOString()});
   }
   throw Error('unexpected origin blocked');
 };
 const req=(auth=token)=>new Request(origin+path,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+auth}});
 try{
   const r=await import('@/app/api/social/community/proposals/[id]/reply-readiness/route');
   await t.test('OFF before any I/O',async()=>{reset();delete process.env.COMMUNITY_REPLY_READINESS_ENABLED;assert.equal((await r.POST(req())).status,503);assert.equal(calls.length,0);});
   await t.test('exact owner and same session, scoped three GET',async()=>{reset();const out=await r.POST(req());assert.equal(out.status,200);assert.deepEqual(await out.json(),{code:'comment_read_capability_observed'});assert.deepEqual(graph,['/v27.0/me','/v27.0/'+media,'/v27.0/'+comment]);assert.equal(budget,3);assert.equal(rowReads,5);});
   await t.test('no session claim',async()=>{reset();const missing=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:owner,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600})+'.'+Buffer.from('fixture-signature').toString('base64url');assert.equal((await r.POST(req(missing))).status,403);assert.equal(graph.length,0)});
   for(const bad of ['role-denied','tampered','duplicate'])await t.test(bad,async()=>{reset();mode=bad;assert.notEqual((await r.POST(req())).status,200);assert.equal(graph.length,0)});
   await t.test('foreign media denied before comment',async()=>{reset();mode='foreign';assert.equal((await r.POST(req())).status,404);assert.deepEqual(graph,['/v27.0/me','/v27.0/'+media]);});
   await t.test('HTTP400 provider throttle cooldown',async()=>{reset();mode='rate';assert.equal((await r.POST(req())).status,503);assert.equal(cooldown,1);assert.equal(graph.length,1);});
 }finally{globalThis.fetch=old;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k]}}
});

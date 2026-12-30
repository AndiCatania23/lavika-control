import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';
import {sha} from './protocol';

const account:string=reviewedSocialRead.igId, page=reviewedSocialRead.pageId;
const admin='00000000-0000-4000-8000-000000000001', viewer='00000000-0000-4000-8000-000000000002', id='00000000-0000-4000-8000-000000000003', grant='00000000-0000-4000-8000-000000000004';
const token='sterile-admin-access-token-xxxxxxxxxxxx', viewerToken='sterile-viewer-access-token-xxxxxxxxxxx';
const media='1111111111', comment='2222222222', unrelated='3333333333', source='ig-media-v1:'+media;
const endpoint='https://control.fixture.invalid/api/social/community/proposals/'+id+'/context';
const sourceText='<svg onload=alert(1)>Synthetic original only';
const digest=sha(JSON.stringify([account,'reply',comment,source,'Proposta sintetica']));
const postTime='2026-01-01T10:00:00Z', commentTime='2026-01-01T11:00:00Z';
const makeRow=()=>({
 id,grant_id:grant,account,kind:'reply',target:comment,source_id:source,suggested_text:'Proposta sintetica' as string|null,body_digest:digest,state:'proposed',reviewer:null as string|null,created_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),
 community_accounts:{account,enabled:true,comment_proposal:true,like_proposal:true},
 community_agent_grants:{id:grant,account,actor:'matteo',enabled:true,expires_at:new Date(Date.now()+7200000).toISOString(),comment_proposal:true,like_proposal:true},
});
type Row=ReturnType<typeof makeRow>;
const hash=(k:string)=>createHash('sha256').update('lavika-social-read-v1|'+k).digest('hex');
const h=(s?:string):Record<string,string>=>s?{Authorization:'Bearer '+s}:{};
const req=(tokenUse?:string,url=endpoint,signal?:AbortSignal,method='GET')=>new Request(url,{headers:h(tokenUse),method,signal});
const response=(body:unknown,status=200,extra:Record<string,string>={})=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json',...extra}});

test('actual Next context route with zero-network request fixtures and real scoped SDK/reader',async t=>{
  // Process is launched with sterile env; no real backend or credentials.
  Object.assign(process.env,{
    NEXT_PUBLIC_SUPABASE_URL:'https://fixture-supabase.invalid',SUPABASE_SERVICE_ROLE_KEY:'synthetic_service_only',
    META_APP_ID:'synthetic-app',META_APP_SECRET:'synthetic-app-secret',META_PAGE_ID:page,META_PAGE_ACCESS_TOKEN:'synthetic-meta',META_IG_BUSINESS_ID:account,
    COMMUNITY_PROPOSALS_ENABLED:'true',COMMUNITY_CONTEXT_ENABLED:'true'
  });
  const originalFetch=globalThis.fetch;
  let row:Row=makeRow(),rowRead=0,authRead=0,roleRead=0,capsRead=0,graphCalls:number=0,allCalls:string[]=[],afterRow:((r:Row)=>Row)|null=null,
      mode:string='normal',mediaPage=1,commentPage=1,owned=new Set<string>(),cursors=new Map<string,{binding:string,after:string}>(),legacyList=false,duplicateRows=false,expiredAbort:AbortController|null=null;
  function reset(){
    row=makeRow();rowRead=authRead=roleRead=capsRead=graphCalls=0;allCalls=[];afterRow=null;mode='normal';mediaPage=1;commentPage=1;
    owned=new Set();cursors=new Map();legacyList=false;duplicateRows=false;expiredAbort=null;
    process.env.COMMUNITY_CONTEXT_ENABLED='true';
  }
  globalThis.fetch=async (input,init):Promise<Response>=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
    const headers=new Headers(init?.headers??(input instanceof Request?input.headers:undefined));
    const method=init?.method??(input instanceof Request?input.method:'GET');
    const signal=init?.signal??(input instanceof Request?input.signal:undefined);
    assert.equal(signal?.aborted??false,false,'no I/O after abort');
    // Only the two fixture origins, represented by mock responses; never call network fallback.
    allCalls.push(url.origin+url.pathname);
    if(url.origin==='https://fixture-supabase.invalid'){
      if(url.pathname==='/auth/v1/user'){
        authRead++;
        if(headers.get('Authorization')==='Bearer '+token&&!(mode==='auth-revoke'&&authRead>1)){
          return response({id:admin,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}});
        }
        if(headers.get('Authorization')==='Bearer '+viewerToken)return response({id:viewer,aud:'authenticated',role:'authenticated',app_metadata:{},user_metadata:{}});
        return response({message:'invalid'},401);
      }
      if(url.pathname==='/rest/v1/dev_admins'){
        roleRead++;
        const isAdmin=url.searchParams.get('user_id')==='eq.'+admin && !(mode==='role-revoke'&&roleRead>1);
        return response(isAdmin?{user_id:admin}:null);
      }
      if(url.pathname==='/rest/v1/community_proposals'){
        rowRead++;
        if(!url.searchParams.get('id')){
          const enabled=process.env.COMMUNITY_CONTEXT_ENABLED==='true';
          assert(url.searchParams.get('select')?.includes('source_id')===enabled,'hint projection only when enabled');
          if(!enabled)return response([{id,kind:row.kind,state:row.state,suggested_text:row.suggested_text,evidence_verified:false,body_digest:row.body_digest,created_at:row.created_at,expires_at:row.expires_at}]);
          assert(url.searchParams.get('select')?.includes('community_agent_grants('));
          return response([legacyList?{...row,source_id:'fixture-comment'}:row]);
        }
        assert.equal(method,'GET');assert.equal(url.searchParams.get('id'),'eq.'+id);
        assert.equal(url.searchParams.get('account'),'eq.'+account);
        assert.equal(url.searchParams.get('limit'),'2');
        if(mode==='abort-row'&&expiredAbort){expiredAbort.abort();throw new DOMException('Aborted','AbortError');}
        if(duplicateRows)return response([row,row]);
        return response([rowRead>1&&afterRow?afterRow(row):row]);
      }
      if(url.pathname.startsWith('/rest/v1/rpc/')){
        const f=url.pathname.split('/').pop();
        const body=JSON.parse(String(init?.body??'{}'));
        if(f==='social_agent_verified'){capsRead++;return response(mode==='cap-revoke'&&capsRead>1?['igMedia']:['igMedia','igComments','igInbox','igMessages']);}
        if(f==='social_read_owned')return response(owned.has(body.p_key));
        if(f==='social_read_remember'){owned.add(body.p_key);return response(true);}
        if(f==='social_read_claim_budget'){
          if(mode==='abort-guard'&&expiredAbort){expiredAbort.abort();throw new DOMException('Aborted','AbortError');}
          return response(mode!=='guard-block');
        }
        if(f==='social_read_cooldown')return response(true);
        if(f==='social_read_issue_cursor'){
          const handle='00000000-0000-4000-8000-'+String(cursors.size+10).padStart(12,'0');
          cursors.set(handle,{binding:body.p_binding,after:body.p_after});return response(handle);
        }
        if(f==='social_read_resolve_cursor'){
          const c=cursors.get(body.p_handle);return response(c?.binding===body.p_binding?c!.after:null);
        }
      }
      throw Error('unapproved fixture operation');
    }
    if(url.origin==='https://graph.facebook.com'){
      graphCalls++;
      assert.equal(method,'GET');
      assert.equal(headers.get('Authorization'),'Bearer synthetic-meta');
      assert.equal(init?.cache,'no-store');assert.equal(init?.redirect,'error');
      assert(signal);
      if(mode==='abort-graph'&&expiredAbort){expiredAbort.abort();throw new DOMException('Aborted','AbortError');}
      if(mode==='provider-limit')return response({error:{code:4}},429,{'retry-after':'60'});
      if(mode==='provider-token')return response({error:{code:190}},401);
      if(mode==='provider-denied')return response({error:{code:10}},403);
      if(url.pathname==='/v25.0/'+account+'/media'){
        assert.equal(url.searchParams.get('fields'),'id,timestamp');
        const next=url.searchParams.has('after');
        return response({data:[{id:mode==='not-owned'||(mediaPage===2&&!next)?unrelated:media,timestamp:postTime}],paging:next?{}:{next:'https://never-follow.invalid/',cursors:{after:'page-two'}}});
      }
      assert.equal(url.pathname,'/v25.0/'+media+'/comments');
      assert.equal(url.searchParams.get('fields'),'id,text,timestamp');
      assert(owned.has(hash(admin+'|igMedia|'+media)));
      const next=url.searchParams.has('after');
      return response({data:[{id:mode==='no-comment'||(commentPage===2&&!next)?unrelated:comment,text:sourceText,username:'never expose',timestamp:commentTime},{id:'4444444444',text:'OTHER COMMENT NEVER EXPOSE'}],paging:next?{}:{next:'https://never-follow.invalid/',cursors:{after:'page-two-comments'}}});
    }
    throw Error('unexpected origin blocked');
  };
  try{
    const route=await import('@/app/api/social/community/proposals/[id]/context/route');
    const list=await import('@/app/api/social/community/proposals/route');
    await t.test('HEAD, malformed path, query and content-length denied pre-auth',async()=>{
      reset();assert.equal(route.HEAD().status,405);assert.equal(route.POST().status,405);
      assert.equal((await route.GET(req(token,endpoint,undefined,'HEAD'))).status,405);
      assert.equal((await route.GET(req(token,endpoint+'?account=override'))).status,400);
      assert.equal((await route.GET(req(token,endpoint+'?'))).status,400);
      assert.equal((await route.GET(req(token,endpoint.replace(id,'invalid')))).status,400);
      assert.equal((await route.GET(new Request(endpoint,{headers:{...h(token),'Content-Length':'2'}}))).status,400);
      assert.equal(allCalls.length,0);
    });
    await t.test('unknown/forged/non-admin rejected with no provider',async()=>{
      reset();
      assert.equal((await route.GET(req())).status,401);
      assert.equal((await route.GET(req('fake-token-xxxxxxxxxxxxxxxx'))).status,401);
      assert.equal((await route.GET(req(viewerToken))).status,403);
      assert.equal(graphCalls,0);assert.equal(rowRead,0);
    });
    await t.test('feature flag off after auth, no row/reader/graph',async()=>{
      reset();delete process.env.COMMUNITY_CONTEXT_ENABLED;assert.equal((await route.GET(req(token))).status,503);
      assert.equal(graphCalls,0);assert.equal(rowRead,0);assert.equal(capsRead,0);
    });
    await t.test('actual exact context and second auth/role/capability/row checks, no identifiers or other comments',async()=>{
      reset();const res=await route.GET(req(token));assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'private, no-store');assert.equal(res.headers.get('Vary'),'Authorization');
      const body=await res.json();assert.equal(body.data.comment.excerpt,sourceText);assert.deepEqual(body.data.post,{time:postTime});assert(Number.isSafeInteger(body.validUntil));assert(body.validUntil>Date.now()&&body.validUntil<=Date.now()+300000);assert.equal(res.headers.get('Referrer-Policy'),'no-referrer');
      for(const value of [comment,media,account,'OTHER COMMENT','username','opaque','permalink','suggested_text'])assert(!JSON.stringify(body).includes(value));
      assert.equal(rowRead,2);assert.equal(authRead,2);assert.equal(roleRead,2);assert.equal(capsRead,2);assert.equal(graphCalls,2);
    });
    await t.test('effective grant expires sooner than proposal; client validity never outlives grant or short TTL',async()=>{
      reset();const grantExpiry=Date.now()+45000;row={...row,community_agent_grants:{...row.community_agent_grants,expires_at:new Date(grantExpiry).toISOString()}};
      const r=await route.GET(req(token));assert.equal(r.status,200);assert.equal((await r.json()).validUntil,grantExpiry);
    });
    await t.test('malformed scoped SDK config fails closed with privacy headers, no provider',async()=>{
      reset();const old=process.env.NEXT_PUBLIC_SUPABASE_URL;process.env.NEXT_PUBLIC_SUPABASE_URL='not-a-url';
      try{const r=await route.GET(req(token));assert.equal(r.status,503);assert.equal(r.headers.get('Cache-Control'),'private, no-store');assert.equal(r.headers.get('Referrer-Policy'),'no-referrer');assert.equal(allCalls.length,0);}finally{process.env.NEXT_PUBLIC_SUPABASE_URL=old;}
    });
    await t.test('canonical like proposal resolves comment, but does not execute or update any action',async()=>{
      reset();row={...row,kind:'like',suggested_text:null,body_digest:sha(JSON.stringify([account,'like',comment,source,null]))};
      const r=await route.GET(req(token));assert.equal(r.status,200);assert.equal(graphCalls,2);
      assert(!allCalls.some(x=>x.includes('community_claim_review')||x.includes('community_finish_review')||x.includes('community_submit')));
    });
    await t.test('legacy/synthetic/DM/wrong account/grant/actor/expiry/digest/reviewer denied without reader',async()=>{
      const mutations:((r:Row)=>Row)[]=[r=>({...r,source_id:'fixture-comment'}),r=>({...r,source_id:media}),r=>({...r,kind:'dm'}),r=>({...r,account:'5555555555'}),r=>({...r,grant_id:'00000000-0000-4000-8000-000000000099'}),r=>({...r,community_agent_grants:{...r.community_agent_grants,actor:'other'}}),r=>({...r,community_agent_grants:{...r.community_agent_grants,enabled:false}}),r=>({...r,community_accounts:{...r.community_accounts,comment_proposal:false}}),r=>({...r,community_agent_grants:{...r.community_agent_grants,expires_at:'2000-01-01T00:00:00Z'}}),r=>({...r,body_digest:'f'.repeat(64)}),r=>({...r,created_at:'invalid'}),r=>({...r,expires_at:new Date(Date.now()-1).toISOString()}),r=>({...r,state:'claimed',reviewer:viewer}),r=>({...r,state:'reviewed'})];
      for(const mutate of mutations){reset();row=mutate(row);assert.equal((await route.GET(req(token))).status,404);assert.equal(graphCalls,0);assert.equal(capsRead,0);}
      reset();duplicateRows=true;assert.equal((await route.GET(req(token))).status,404);assert.equal(graphCalls,0);
    });
    await t.test('no media membership never reads comments; second page and total cap',async()=>{
      reset();mode='not-owned';assert.equal((await (await route.GET(req(token))).json()).code,'ownership_unverified');assert.equal(graphCalls,2);assert(!allCalls.some(x=>x.endsWith('/comments')));
      reset();mediaPage=2;assert.equal((await route.GET(req(token))).status,200);assert.equal(graphCalls,3);
      reset();commentPage=2;assert.equal((await route.GET(req(token))).status,200);assert.equal(graphCalls,3);
      reset();mediaPage=2;commentPage=2;assert.equal((await route.GET(req(token))).status,404);assert.equal(graphCalls,3);
    });
    await t.test('missing target never exposes page unrelated contents; provider errors/guard stop, no retries',async()=>{
      for(const variant of ['no-comment','provider-limit','provider-token','provider-denied','guard-block']){
        reset();mode=variant;const res=await route.GET(req(token));const body=await res.json();assert.notEqual(res.status,200);assert(!('data'in body));
        assert.equal(graphCalls,variant==='no-comment'?3:variant==='guard-block'?0:1);
      }
    });
    await t.test('late revocation of auth/admin/capability/grant/digest/state suppresses original',async()=>{
      for (const variant of ['auth-revoke','role-revoke','cap-revoke']){
        reset();mode=variant;const r=await route.GET(req(token));assert.notEqual(r.status,200);assert(!('data'in await r.json()));assert.equal(graphCalls,2);
      }
      const changes:((r:Row)=>Row)[]=[r=>({...r,body_digest:'f'.repeat(64)}),r=>({...r,grant_id:'00000000-0000-4000-8000-000000000099'}),r=>({...r,state:'reviewed'}),r=>({...r,community_agent_grants:{...r.community_agent_grants,enabled:false}}),r=>({...r,expires_at:new Date(Date.now()-1000).toISOString()})];
      for(const mutate of changes){reset();afterRow=mutate;const res=await route.GET(req(token));assert.equal(res.status,404);assert(!('data'in await res.json()));assert.equal(graphCalls,2);}
    });
    await t.test('cancellation at PostgREST, guard and graph aborts later reads, no returned data',async()=>{
      for(const variant of ['abort-row','abort-guard','abort-graph']){
        reset();mode=variant;expiredAbort=new AbortController();const r=await route.GET(req(token,endpoint,expiredAbort.signal));
        assert.notEqual(r.status,200);assert(!('data'in await r.json()));assert.equal(graphCalls,variant==='abort-graph'?1:0);
      }
    });
    await t.test('admin list hints only for canonical source, raw identifiers excluded',async()=>{
      reset();const result=await list.GET(req(token,'https://control.fixture.invalid/api/social/community/proposals'));assert.equal(result.status,200);
      const body=await result.json();assert.equal(body.items[0].context_available_for_lookup,true);
      for(const key of ['target','source_id','account','reviewer','community_accounts','community_agent_grants','grant_id'])assert(!(key in body.items[0]));
      legacyList=true;const legacy=await list.GET(req(token,'https://control.fixture.invalid/api/social/community/proposals'));assert.equal((await legacy.json()).items[0].context_available_for_lookup,false);legacyList=false;
      const changes:((r:Row)=>Row)[]=[r=>({...r,body_digest:'f'.repeat(64)}),r=>({...r,grant_id:'00000000-0000-4000-8000-000000000099'}),r=>({...r,community_agent_grants:{...r.community_agent_grants,enabled:false}}),r=>({...r,community_agent_grants:{...r.community_agent_grants,actor:'foreign'}}),r=>({...r,community_accounts:{...r.community_accounts,comment_proposal:false}}),r=>({...r,community_agent_grants:{...r.community_agent_grants,expires_at:'2000-01-01T00:00:00Z'}})];
      for(const mutate of changes){reset();row=mutate(row);const r=await list.GET(req(token,'https://control.fixture.invalid/api/social/community/proposals'));assert.equal((await r.json()).items[0].context_available_for_lookup,false);}
      reset();delete process.env.COMMUNITY_CONTEXT_ENABLED;const off=await list.GET(req(token,'https://control.fixture.invalid/api/social/community/proposals'));const offItem=(await off.json()).items[0];assert(!('context_available_for_lookup'in offItem));assert(!('target'in offItem));assert.equal(off.headers.get('Referrer-Policy'),'no-referrer');
      assert.equal(graphCalls,0);
    });
  }finally{globalThis.fetch=originalFetch;}
});

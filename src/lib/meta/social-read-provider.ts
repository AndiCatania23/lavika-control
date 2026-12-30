import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';
import {supabaseServer} from '@/lib/supabaseServer';
import { getMetaConfig } from '@/lib/meta/client';
import {makeInstagramInboxTransport} from '@/lib/meta/instagram-login-inbox';
import {socialReadGuard, socialReadGuardFor} from '@/lib/meta/social-read-guard-store';
import { createSocialReader, GraphReply, Transport } from '@/lib/meta/social-read';
// Explicit reviewed enable-list; undefined -> no Graph reads, no automatic capability test.
const GraphOrigin='https://graph.facebook.com';
export function graphReadTransport(token:string,signal?:AbortSignal):Transport{
 return async (path,query):Promise<GraphReply>=>{
  if(!/^\/[A-Za-z0-9_]+\/(media|published_posts|comments|conversations|messages)$/.test(path))throw Error('path blocked');
  const url=new URL('/v25.0'+path,GraphOrigin);for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
  signal?.throwIfAborted();
  const perCall=AbortSignal.timeout(10000);
  const res=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,perCall]):perCall});
  // Never log raw response, raw path or paging URLs.
  const body=await res.json().catch(()=>({})) as {data?:Record<string,unknown>[];error?:{code?:number};paging?:{next?:string;cursors?:{after?:string}}};
  const retry=Number(res.headers.get('retry-after')??0);
  const header=(name:string)=>{try{return JSON.parse(res.headers.get(name)??'{}') as Record<string,unknown>}catch{return {}}};
  const appUsage=header('x-app-usage');
  const pageUsage=header('x-page-usage');
  const businessUsage=header('x-business-use-case-usage');
  const gather=(v:unknown):number[]=>{
    if(!v||typeof v!=='object')return [];
    return Object.entries(v).flatMap(([k,x])=>['call_count','total_cputime','total_time'].includes(k)&&typeof x==='number'?[x]:gather(x));
  };
  return {status:res.status,errorCode:body.error?.code,retryAfterMs:retry>0?retry*1000:undefined,
   usagePercent:Math.max(0,...gather(appUsage),...gather(pageUsage),...gather(businessUsage)),
   data:Array.isArray(body.data)?body.data:[],paging:{hasNext:Boolean(body.paging?.next),after:body.paging?.cursors?.after}};
 }
}
async function buildReader(canary:boolean,client:typeof supabaseServer,contextSignal?:AbortSignal){
 if(!client||contextSignal?.aborted)return null;
 const guard=contextSignal?socialReadGuardFor(client):socialReadGuard;
 const {data:verified,error}=await client.rpc('social_agent_verified');
 if(error)return null;
 const configured=new Set<string>(canary?[...reviewedSocialRead.canary]:Array.isArray(verified)?verified:[]);
 if(contextSignal){
  if(!configured.has('igMedia')||!configured.has('igComments')||contextSignal.aborted)return null;
  for(const op of configured)if(op!=='igMedia'&&op!=='igComments')configured.delete(op);
 }
 if(!configured.size)return null;
 // Capability revocations are checked on each call; avoid stale authorization caches.
 return (async()=>{
   try{
    const cfg=getMetaConfig();if(!cfg)return null;
    // Restrict account to explicitly reviewed full IDs, not user input or suffix matching.
    if(cfg.pageId!==reviewedSocialRead.pageId||cfg.igBusinessId!==reviewedSocialRead.igId)return null;
    // Scopes baseline verified by the protected health route and approved explicitly.
    // Do not debug the token per cold start; provider revocation/errors stop the read.
    const scopes=new Set<string>(reviewedSocialRead.scopes); await guard.ownership('lavika-guard-readiness-probe');
    if(contextSignal?.aborted)return null;
    const igToken=process.env.META_IG_LOGIN_TOKEN;
    const oldTransport=graphReadTransport(cfg.pageAccessToken,contextSignal);
    // Instagram Login is dedicated to inbox and messages; never fall back to publisher credentials.
    let transport:Transport=oldTransport;
    if(contextSignal){
      transport=(path,query,op)=>{contextSignal.throwIfAborted();if(op!=='igMedia'&&op!=='igComments')throw Error('context operation blocked');return oldTransport(path,query,op)};
    }else if(igToken){
      const inbox=makeInstagramInboxTransport({token:igToken,igId:cfg.igBusinessId,username:'lavikasport',pageId:cfg.pageId,reserve:()=>socialReadGuard.claimBudget(cfg.pageId)});
      transport=(path,query,op)=>op==='igInbox'||op==='igMessages'?inbox(path,query,op):oldTransport(path,query,op);
    }else{
      configured.delete('igInbox');
      configured.delete('igMessages');
    }
    const reader=createSocialReader({accounts:{ig:cfg.igBusinessId,fb:cfg.pageId},scopes,capabilities:configured,transport,guard});
    return reader;
   }catch{return null}
 })();
}

export function getSocialReader(canary=false){return buildReader(canary,supabaseServer)}
/** Context only: live verified IG capabilities, scoped cancellation, no inbox or canary. */
export function getCommunityContextReader(client:typeof supabaseServer,signal:AbortSignal){return buildReader(false,client,signal)}

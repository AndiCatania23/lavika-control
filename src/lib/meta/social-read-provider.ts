import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';
import {supabaseServer} from '@/lib/supabaseServer';
import { getMetaConfig } from '@/lib/meta/client';
import {makeInstagramInboxTransport} from '@/lib/meta/instagram-login-inbox';
import {socialReadGuard} from '@/lib/meta/social-read-guard-store';
import { createSocialReader, GraphReply, Transport } from '@/lib/meta/social-read';
// Explicit reviewed enable-list; undefined -> no Graph reads, no automatic capability test.
const GraphOrigin='https://graph.facebook.com';
export function graphReadTransport(token:string):Transport{
 return async (path,query):Promise<GraphReply>=>{
  if(!/^\/[A-Za-z0-9_]+\/(media|published_posts|comments|conversations|messages)$/.test(path))throw Error('path blocked');
  const url=new URL('/v25.0'+path,GraphOrigin);for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
  const res=await fetch(url,{method:'GET',headers:{Authorization:'Bearer '+token},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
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
export async function getSocialReader(canary=false){
 if(!supabaseServer)return null;
 const {data:verified,error}=await supabaseServer.rpc('social_agent_verified');
 if(error)return null;
 const configured=new Set<string>(canary?[...reviewedSocialRead.canary]:Array.isArray(verified)?verified:[]);
 if(!configured.size)return null;
 // Capability revocations are checked on each call; avoid stale authorization caches.
 return (async()=>{
   try{
    const cfg=getMetaConfig();if(!cfg)return null;
    // Restrict account to explicitly reviewed full IDs, not user input or suffix matching.
    if(cfg.pageId!==reviewedSocialRead.pageId||cfg.igBusinessId!==reviewedSocialRead.igId)return null;
    // Scopes baseline verified by the protected health route and approved explicitly.
    // Do not debug the token per cold start; provider revocation/errors stop the read.
    const scopes=new Set<string>(reviewedSocialRead.scopes); await socialReadGuard.ownership('lavika-guard-readiness-probe');
    const igToken=process.env.META_IG_LOGIN_TOKEN;
    const oldTransport=graphReadTransport(cfg.pageAccessToken);
    // New login supports only inbox metadata; never send an IG token to Facebook.
    // Message detail requires separate capability verification; disabled in this release.
    let transport=oldTransport;
    if(igToken){
      configured.delete('igMessages');
      const inbox=makeInstagramInboxTransport({token:igToken,igId:cfg.igBusinessId,username:'lavikasport',pageId:cfg.pageId,reserve:()=>socialReadGuard.claimBudget(cfg.pageId)});
      transport=(path,query)=>path===`/${cfg.pageId}/conversations`&&query.platform==='instagram'?inbox(path,query):oldTransport(path,query);
    }
    const reader=createSocialReader({accounts:{ig:cfg.igBusinessId,fb:cfg.pageId},scopes,capabilities:configured,transport,guard:socialReadGuard});
    return reader;
   }catch{return null}
 })();
}

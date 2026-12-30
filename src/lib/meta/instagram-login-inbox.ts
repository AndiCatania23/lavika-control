import type {GraphReply,Transport} from './social-read';
/** Provider-specific Instagram Login; no token from client or fallback to publisher token. */
export const makeInstagramInboxTransport=(opts:{token:string;igId:string;username:string;pageId:string;reserve:()=>Promise<boolean>;request?:typeof fetch}):Transport=>async(path,query,op)=>{
 const isInbox=(op===undefined||op==='igInbox')&&path===`/${opts.pageId}/conversations`&&query.platform==='instagram'&&query.fields==='id,updated_time'&&query.limit==='20'&&!Object.keys(query).some(k=>!['platform','fields','limit','after'].includes(k))&&(query.after===undefined||query.after.length<=2048);
 const thread=op==='igMessages'?/^\/([A-Za-z0-9_]{1,120})\/messages$/.exec(path)?.[1]:undefined;
 const isMessage=Boolean(thread)&&['id,created_time','id,created_time,message'].includes(query.fields)&&query.limit==='20'&&!Object.keys(query).some(k=>!['fields','limit'].includes(k));
 if(!isInbox&&!isMessage)return {status:403};
 if(!opts.token||!await opts.reserve())return {status:429,retryAfterMs:60000};
 const request=opts.request??fetch;
 const get=async(url:URL)=>{
  const res=await request(url,{method:'GET',headers:{Authorization:`Bearer ${opts.token}`},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
  const body=await res.json().catch(()=>({})) as Record<string,unknown>;
  const err=body.error as {code?:number}|undefined;
  const retry=Number(res.headers.get('retry-after')??0);
  const usage=(name:string)=>{try{return JSON.parse(res.headers.get(name)??'{}') as Record<string,unknown>}catch{return {}}};
  const gather=(v:unknown):number[]=>!v||typeof v!=='object'?[]:Object.entries(v).flatMap(([k,x])=>['call_count','total_cputime','total_time'].includes(k)&&typeof x==='number'?[x]:gather(x));
  return {body,info:{status:res.status,errorCode:err?.code,retryAfterMs:retry>0?retry*1000:undefined,usagePercent:Math.max(0,...gather(usage('x-app-usage')),...gather(usage('x-business-use-case-usage')))}};
 };
 try{
  const identity=await get(new URL('https://graph.instagram.com/v27.0/me?fields=id,user_id,username'));
  if(identity.info.status!==200)return identity.info;
  if(identity.body.username!==opts.username||![identity.body.user_id,identity.body.id].includes(opts.igId))return {status:403};
  if((identity.info.usagePercent??0)>=80)return {status:429,retryAfterMs:60000};
  if(isMessage){
   // Ownership is established by the account-bound social reader; also validate the returned thread.
   const conversation=new URL('https://graph.instagram.com/v27.0/'+encodeURIComponent(thread!));
   conversation.searchParams.set('fields','messages');
   const result=await get(conversation);
   if(result.info.status!==200)return result.info;
   if(result.body.id!==thread)return {status:403};
   const nested=result.body.messages as {data?:unknown[]}|undefined;
   const safeId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_=-]{1,512}$/.test(v);
   const items=(Array.isArray(nested?.data)?nested.data.slice(0,20):[]).flatMap((v:unknown)=>{
    if(!v||typeof v!=='object')return [];
    const x=v as {id?:unknown;created_time?:unknown};
    return safeId(x.id)?[{id:x.id,created_time:typeof x.created_time==='string'?x.created_time:null}]:[];
   });
   if(query.fields==='id,created_time')return {...result.info,data:items};
   const newest=items.filter(x=>x.created_time&&Number.isFinite(Date.parse(x.created_time))).sort((a,b)=>Date.parse(b.created_time!)-Date.parse(a.created_time!))[0];
   if(!newest)return {...result.info,data:[]};
   if((result.info.usagePercent??0)>=80||!await opts.reserve())return {status:429,retryAfterMs:60000};
   const message=new URL('https://graph.instagram.com/v27.0/'+encodeURIComponent(newest.id));
   message.searchParams.set('fields','id,created_time,message');
   const detail=await get(message);
   if(detail.info.status!==200)return detail.info;
   if(detail.body.id!==newest.id)return {status:403};
   return {...detail.info,data:[{id:newest.id,created_time:newest.created_time,message:typeof detail.body.message==='string'?detail.body.message.slice(0,4000):''}]};
  }
  const url=new URL('https://graph.instagram.com/v27.0/me/conversations');
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
  const result=await get(url);
  const rows=Array.isArray(result.body.data)?result.body.data:[];
  const paging=result.body.paging as {next?:string;cursors?:{after?:string}}|undefined;
  // Strip any personal sender/recipient details even if returned unexpectedly.
  return {...result.info,data:rows.slice(0,20).flatMap((v:unknown)=>{if(!v||typeof v!=='object')return [];const x=v as {id?:unknown;updated_time?:unknown};return typeof x.id==='string'?[{id:x.id,updated_time:typeof x.updated_time==='string'?x.updated_time:null}]:[]}),paging:{hasNext:Boolean(paging?.next),after:paging?.cursors?.after}};
 }catch{return {status:503}}
};

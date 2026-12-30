/** Server-only, read-only adapters, no arbitrary path/Graph next URLs. */
import {randomUUID} from 'node:crypto';
export type Operation='igMedia'|'fbPosts'|'igComments'|'fbComments'|'igInbox'|'fbInbox'|'igMessages'|'fbMessages';
type Route={platform:'instagram'|'facebook';edge:string;kind:'account'|'page'|'resource';scopes:readonly string[];fields:string;ownedBy?:Operation;params?:Record<string,string>};
const routes:Record<Operation,Route>={
 igMedia:{platform:'instagram',kind:'account',edge:'media',scopes:['instagram_basic'],fields:'id,timestamp'},
 fbPosts:{platform:'facebook',kind:'account',edge:'published_posts',scopes:['pages_read_engagement'],fields:'id,created_time'},
 igComments:{platform:'instagram',kind:'resource',ownedBy:'igMedia',edge:'comments',scopes:['instagram_basic','instagram_manage_comments'],fields:'id,text,timestamp'},
 fbComments:{platform:'facebook',kind:'resource',ownedBy:'fbPosts',edge:'comments',scopes:['pages_read_engagement','pages_read_user_content'],fields:'id,message,created_time'},
 igInbox:{platform:'instagram',kind:'page',edge:'conversations',scopes:['instagram_basic','instagram_manage_messages','pages_manage_metadata'],fields:'id,updated_time',params:{platform:'instagram'}},
 fbInbox:{platform:'facebook',kind:'page',edge:'conversations',scopes:['pages_messaging','pages_read_engagement','pages_manage_metadata'],fields:'id,updated_time',params:{platform:'messenger'}},
 igMessages:{platform:'instagram',kind:'resource',ownedBy:'igInbox',edge:'messages',scopes:['instagram_basic','instagram_manage_messages','pages_manage_metadata'],fields:'id,created_time,message'},
 fbMessages:{platform:'facebook',kind:'resource',ownedBy:'fbInbox',edge:'messages',scopes:['pages_messaging','pages_read_engagement','pages_manage_metadata'],fields:'id,created_time,message'},
};
export type GraphReply={status:number;errorCode?:number;retryAfterMs?:number;usagePercent?:number;data?:Record<string,unknown>[];paging?:{hasNext:boolean;after?:string}};
export type Transport=(path:string,query:Record<string,string>,operation?:Operation)=>Promise<GraphReply>;
const idOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_]{1,120}$/.test(v);
export interface GuardStore {
 ownership(key:string): Promise<boolean>;
 remember(key:string): Promise<void>;
 resolveCursor(handle:string,binding:string):Promise<string|null>;
 issueCursor(binding:string,after:string):Promise<string|null>;
 claimBudget(key:string):Promise<boolean>;
 cooldown(key:string,delayMs:number):Promise<void>;
}
type Options={accounts:{ig:string;fb:string};scopes:Set<string>;capabilities:Set<string>;transport:Transport;now?:()=>number;guard?:GuardStore};
export type ReadResult={status:number;code:string;data?:{id:string;time:string|null;text?:string}[];cursor?:string|null};
export function createSocialReader({accounts,scopes,capabilities,transport,now=()=>Date.now(),guard}:Options){
 const cursors=new Map<string,{key:string;after:string;expires:number}>(), owned=new Map<string,number>(), cooldown=new Map<string,number>(), spent=new Map<string,number[]>();
 // Per-instance ephemeral capability handles; production gate requires distributed rate/TTL store.
 const fail=(status:number,code:string):ReadResult=>({status,code});
 const local:GuardStore={
   async ownership(key){return owned.has(key)},
   async remember(key){if(owned.size<2000)owned.set(key,now()+300000)},
   async resolveCursor(handle,binding){const c=cursors.get(handle);return c?.key===binding?c.after:null},
   async issueCursor(binding,after){if(cursors.size>=1000)return null;const k=randomUUID();cursors.set(k,{key:binding,after,expires:now()+300000});return k},
   async claimBudget(key){if((cooldown.get(key)??0)>now())return false;const times=(spent.get(key)??[]).filter(t=>t>now()-60000);if(times.length>=3)return false;spent.set(key,[...times,now()]);return true},
   async cooldown(key,delay){cooldown.set(key,Math.max(cooldown.get(key)??0,now()+delay))},
 };
 const state=guard??local;
 function cleanup(){
   for(const [k,v] of cursors)if(v.expires<now())cursors.delete(k);
   for(const [k,exp] of owned)if(exp<now())owned.delete(k);
 }
 async function readCore(adminId:string,request:Request,metadataOnly=false):Promise<ReadResult>{
   cleanup();if(request.method!=='GET')return fail(405,'read_only');
   const p=new URL(request.url).searchParams;
   if(p.has('account'))return fail(403,'fixed_lavika_account_only');
   const op=p.get('op') as Operation;
   if(!Object.prototype.hasOwnProperty.call(routes,op))return fail(400,'unknown_operation');
   const r=routes[op];
   if(metadataOnly&&(op==='fbMessages'||(op==='igMessages'&&p.get('detail')==='1')))return fail(403,'canary_metadata_only');
   if(!r.scopes.every(s=>scopes.has(s)))return fail(403,'missing_scope');
   if(!capabilities.has(op))return fail(503,'capability_unverified');
   const account=r.platform==='instagram'?accounts.ig:accounts.fb;
   let id=r.kind==='page'?accounts.fb:account;
   const resource=p.get('id');const detail=p.get('detail')==='1';
   if(r.kind==='resource'){
     if(!idOk(resource)||!await state.ownership(adminId+'|'+r.ownedBy+'|'+resource))return fail(403,'ownership_unverified');
     id=resource;
   } else if(resource)return fail(400,'unexpected_resource');
   if(!idOk(id))return fail(503,'account_config_invalid');
   const binding=adminId+'|'+op+'|'+id+'|'+detail;
   const handle=p.get('cursor');let after:string|undefined;
   if(handle){const c=await state.resolveCursor(handle,binding);if(c===null)return fail(400,'cursor_invalid');after=c}
   // Shared token budget accounts for both parents; process-local only, fail-safe lower bound.
   const budgetKey=accounts.fb;
   if(!await state.claimBudget(budgetKey))return fail(429,'backoff');
   const messageOp=op==='igMessages'||op==='fbMessages';
   const fields=metadataOnly ? r.fields.split(',').filter(f=>!['text','message'].includes(f)).join(',') : messageOp&&!detail?'id,created_time':r.fields;
   try{
    const res=await transport('/'+id+'/'+r.edge,{fields,limit:'20',...r.params,...(after?{after}:{})},op);
    if(res.status===401||res.errorCode===190)return fail(401,'reauth_required');
    if(res.status===403||[10,200,283].includes(res.errorCode??-1))return fail(403,'permissions');
    if(res.status===429||[4,17,32,613,80001,80006].includes(res.errorCode??-1)){
      await state.cooldown(budgetKey,Math.max(60000,Math.min(3600000,res.retryAfterMs??60000)));return fail(429,'backoff');
    }
    if((res.usagePercent??0)>=80)await state.cooldown(budgetKey,60000);
    if(res.status!==200)return fail(503,'provider_unavailable');
    const data=[] as {id:string;time:string|null;text?:string}[];
    for(const v of (res.data??[]).slice(0,20)){
      if(!(op==='igMessages'?typeof v.id==='string'&&/^[A-Za-z0-9_=-]{1,512}$/.test(v.id):idOk(v.id)))continue;
      const stamp=v.timestamp??v.created_time??v.updated_time;
      const item:{id:string;time:string|null;text?:string}={id:v.id as string,time:typeof stamp==='string'?stamp:null};
      if(op==='igMedia'||op==='fbPosts'||op==='igInbox'||op==='fbInbox'){
        await state.remember(adminId+'|'+op+'|'+v.id);
      }else if(!metadataOnly&&(!messageOp||detail))item.text=String(v.text??v.message??'').slice(0,4000);
      data.push(item);
    }
    let cursor:string|null=null;
    if(res.paging?.hasNext&&typeof res.paging.after==='string'&&res.paging.after.length<=2048){
      cursor=await state.issueCursor(binding,res.paging.after);
    }
    return {status:200,code:'ok',data,cursor};
   }catch{return fail(503,'provider_unavailable')}
 }
 return {read:async(adminId:string,request:Request,metadataOnly=false):Promise<ReadResult>=>{try{return await readCore(adminId,request,metadataOnly)}catch{return fail(503,'guard_unavailable')}}};
}

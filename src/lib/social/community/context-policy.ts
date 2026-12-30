import {hex, parseProposal, uuid} from './protocol';
import type {ReadResult} from '@/lib/meta/social-read';
import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';

export const CONTEXT_PANE_TTL_MS=300000;
export const CONTEXT_ROW_SELECT='id,grant_id,account,kind,target,source_id,suggested_text,body_digest,state,reviewer,created_at,expires_at,evidence_verified,community_accounts(account,enabled,comment_proposal,like_proposal),community_agent_grants(id,account,actor,enabled,expires_at,comment_proposal,like_proposal)';
export const contextEnabled=()=>process.env.COMMUNITY_PROPOSALS_ENABLED==='true'&&process.env.COMMUNITY_CONTEXT_ENABLED==='true';
const numeric=(s:unknown):s is string=>typeof s==='string'&&/^[0-9]{5,32}$/.test(s);
export const sourceMedia=(s:unknown)=>typeof s==='string'&&/^ig-media-v1:[0-9]{5,32}$/.test(s)?s.slice('ig-media-v1:'.length):null;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const time=(v:unknown)=>typeof v==='string'?Date.parse(v):NaN;
const pending=(r:Record<string,unknown>,admin:string)=>r.state==='proposed'&&r.reviewer===null||r.state==='claimed'&&r.reviewer===admin;

/** List hint only. A matching prefix does not prove a real comment exists. */
function basicContextHint(row:unknown,admin:string,now=Date.now()){
  if(!record(row)||!uuid(row.id)||row.account!==reviewedSocialRead.igId||!numeric(row.target)||!sourceMedia(row.source_id)||row.target===sourceMedia(row.source_id)||!['reply','like'].includes(String(row.kind))||!pending(row,admin))return false;
  const c=time(row.created_at),e=time(row.expires_at);
  return Number.isFinite(c)&&Number.isFinite(e)&&c<=now+1000&&e>now&&e>c&&e-c<=86401000;
}

export type ContextBinding={id:string;media:string;target:string;digest:string;stable:string;expires:number};
export function contextBinding(row:unknown,admin:string,requestedId:string,now=Date.now()):ContextBinding|null{
  if(!record(row)||row.id!==requestedId||!basicContextHint(row,admin,now)||!record(row.community_accounts)||!record(row.community_agent_grants))return null;
  const a=row.community_accounts,g=row.community_agent_grants;
  const kind=row.kind==='reply'?'reply':'like';
  const scope=kind==='reply'?'comment_proposal':'like_proposal';
  const grantExpires=time(g.expires_at);
  if(a.account!==row.account||a.enabled!==true||a[scope]!==true||!uuid(row.grant_id)||g.id!==row.grant_id||g.account!==a.account||g.actor!=='matteo'||g.enabled!==true||g[scope]!==true||!Number.isFinite(grantExpires)||grantExpires<=now||!hex(row.body_digest))return null;
  try{
    const proposal=parseProposal(Buffer.from(JSON.stringify({account:row.account,kind:row.kind,source:row.source_id,target:row.target,text:row.suggested_text})));
    if(!proposal||proposal.digest!==row.body_digest)return null;
    const media=sourceMedia(row.source_id)!;
    return {id:requestedId,media,target:proposal.target,digest:proposal.digest,expires:Math.min(time(row.expires_at),grantExpires),stable:JSON.stringify([
      row.id,row.account,row.kind,row.target,row.source_id,row.body_digest,row.state,row.reviewer,row.created_at,row.expires_at,row.grant_id,a.account,a.enabled,a[scope],g.id,g.account,g.actor,g.enabled,g[scope],g.expires_at
    ])};
  }catch{return null;}
}

export function contextHint(row:unknown,admin:string,now=Date.now()){
  return record(row)&&uuid(row.id)&&contextBinding(row,admin,row.id,now)!==null;
}

export type ContextResult={status:number;code:string;data?:{comment:{excerpt:string;time:string|null;possiblyTruncated:boolean};post:{time:string|null}}};
type Reader={read:(admin:string,req:Request,metadataOnly?:boolean)=>Promise<ReadResult>};
const unavailable=(code='context_unavailable',status=404):ContextResult=>({status,code});
const failRead=(r:ReadResult):ContextResult=>r.status===429?unavailable('backoff',429):r.status===401?unavailable('provider_reauth_required',503):r.status===403?unavailable('provider_unavailable',503):unavailable('provider_unavailable',503);
const validTime=(v:unknown,now:number)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Date.parse(v)<=now+60000?v:null;

/** No external identifiers or other comments in projection. Shared reader only; max 2+1 or 1+2. */
export async function resolveCommentContext(binding:ContextBinding,admin:string,reader:Reader,signal:AbortSignal,deadline:number,now=Date.now):Promise<ContextResult>{
  let count=0;
  const read=async(op:'igMedia'|'igComments',id:string|null,cursor:string|null):Promise<ReadResult|null>=>{
    signal.throwIfAborted();
    if(count>=3||deadline-now()<11000||binding.expires<=now())return null;
    count++;
    const u=new URL('https://localhost/api/social/read');
    u.searchParams.set('op',op);
    if(id)u.searchParams.set('id',id);
    if(cursor)u.searchParams.set('cursor',cursor);
    const r=await reader.read(admin,new Request(u,{signal}),false);
    signal.throwIfAborted();
    return r;
  };
  let parent:NonNullable<ReadResult['data']>[number]|undefined,cursor:string|null=null;
  for(let i=0;i<2;i++){
    const r=await read('igMedia',null,cursor);
    if(!r)return unavailable('bounded_incomplete');
    if(r.status!==200)return failRead(r);
    const found=(r.data??[]).filter(v=>v.id===binding.media);
    if(found.length>1)return unavailable();
    if(found.length===1){parent=found[0];break;}
    cursor=r.cursor??null;if(!cursor)break;
  }
  if(!parent)return unavailable('ownership_unverified');
  cursor=null;
  let original:NonNullable<ReadResult['data']>[number]|undefined;
  for(let i=0;i<2&&count<3;i++){
    const r=await read('igComments',binding.media,cursor);
    if(!r)return unavailable('bounded_incomplete');
    if(r.status!==200)return failRead(r);
    const found=(r.data??[]).filter(v=>v.id===binding.target);
    if(found.length>1)return unavailable();
    if(found.length===1){original=found[0];break;}
    cursor=r.cursor??null;if(!cursor)break;
  }
  if(!original||typeof original.text!=='string'||!original.text.trim())return unavailable(cursor?'bounded_incomplete':'comment_unavailable');
  const current=now(),ct=validTime(original.time,current),pt=validTime(parent.time,current);
  if(ct&&pt&&Date.parse(ct)<Date.parse(pt)-1000)return unavailable();
  const chars=Array.from(original.text);
  return {status:200,code:'verified_context',data:{comment:{excerpt:chars.slice(0,1000).join(''),time:ct,possiblyTruncated:chars.length>1000},post:{time:pt}}};
}

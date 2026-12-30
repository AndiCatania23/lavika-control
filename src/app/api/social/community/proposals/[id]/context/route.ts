import { NextResponse } from 'next/server';
import { requireControlAdmin } from '@/lib/meta/control-admin';
import { getCommunityContextReader } from '@/lib/meta/social-read-provider';
import { reviewedSocialRead } from '@/lib/meta/social-read-reviewed-config';
import { contextScopedDb } from '@/lib/social/community/scoped-db';
import { CONTEXT_PANE_TTL_MS,CONTEXT_ROW_SELECT,contextBinding,contextEnabled,resolveCommentContext } from '@/lib/social/community/context-policy';
import { uuid } from '@/lib/social/community/protocol';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;

const headers={'Cache-Control':'private, no-store','Vary':'Authorization','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const out=(code:string,status:number,extra:object={})=>NextResponse.json({code,...extra},{status,headers});
const notAllowed=()=>NextResponse.json({code:'method_not_allowed'},{status:405,headers:{...headers,Allow:'GET'}});
export const HEAD=notAllowed;
export const POST=notAllowed;
export const PUT=notAllowed;
export const PATCH=notAllowed;
export const DELETE=notAllowed;
export const OPTIONS=notAllowed;

export async function GET(req:Request){
  if(req.method!=='GET')return notAllowed();
  // No query (including bare '?'), fragment, body, resource override or route alias.
  if(req.url.includes('?')||req.url.includes('#')||req.body!==null||req.headers.has('transfer-encoding')||(req.headers.has('content-length')&&req.headers.get('content-length')!=='0'))return out('invalid_request',400);
  const match=/^\/api\/social\/community\/proposals\/([a-f0-9-]{36})\/context$/.exec(new URL(req.url).pathname);
  if(!match||!uuid(match[1]))return out('invalid_request',400);
  const id=match[1],deadline=Date.now()+25000;
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(25000)]);
  try{
    const db=contextScopedDb(signal);
    if(signal.aborted)return out('unavailable',503);
    const auth=await requireControlAdmin(req,db);
    signal.throwIfAborted();
    if(!auth.ok)return out('unauthorized',auth.status);
    if(!db||!contextEnabled())return out('disabled',503);
    const load=async()=>{
      signal.throwIfAborted();
      const {data,error}=await db.from('community_proposals').select(CONTEXT_ROW_SELECT).eq('id',id).eq('account',reviewedSocialRead.igId).limit(2);
      signal.throwIfAborted();
      if(error)throw Error('lookup unavailable');
      return Array.isArray(data)&&data.length===1?data[0]:null;
    };
    const before=contextBinding(await load(),auth.id,id);
    if(!before)return out('context_unavailable',404);
    const reader=await getCommunityContextReader(db,signal);
    signal.throwIfAborted();
    if(!reader||!contextEnabled())return out('unavailable',503);
    const result=await resolveCommentContext(before,auth.id,reader,signal,deadline);
    if(result.status!==200)return out(result.code,result.status);
    // Success is suppressed after role/session/feature/capability or state/grant expiry changes.
    signal.throwIfAborted();
    if(!contextEnabled())return out('disabled',503);
    const againAuth=await requireControlAdmin(req,db);
    signal.throwIfAborted();
    if(!againAuth.ok||againAuth.id!==auth.id)return out('unauthorized',againAuth.ok?403:againAuth.status);
    if(!await getCommunityContextReader(db,signal))return out('unavailable',503);
    signal.throwIfAborted();
    const after=contextBinding(await load(),auth.id,id);
    signal.throwIfAborted();
    if(!after||after.stable!==before.stable)return out('context_unavailable',404);
    const now=Date.now();
    if(!contextEnabled()||now>=deadline||now>=after.expires)return out('unavailable',503);
    const validUntil=Math.min(after.expires,now+CONTEXT_PANE_TTL_MS);
    return out(result.code,200,{data:result.data,validUntil});
  }catch{return out('unavailable',503);}
}

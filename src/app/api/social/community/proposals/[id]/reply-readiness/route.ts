import {requireControlAdmin} from '@/lib/meta/control-admin';
import {reviewedSocialRead} from '@/lib/meta/social-read-reviewed-config';
import {socialReadGuardFor} from '@/lib/meta/social-read-guard-store';
import {contextScopedDb} from '@/lib/social/community/scoped-db';
import {CONTEXT_ROW_SELECT,contextBinding} from '@/lib/social/community/context-policy';
import {sha,uuid} from '@/lib/social/community/protocol';
import {makeReadinessHandler} from '@/lib/social/community/reply-readiness.mjs';
import {replyReadinessConfig} from '@/lib/social/community/reply-readiness-config';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=30;
const headers={'Cache-Control':'private, no-store','Vary':'Authorization','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const denied=()=>Response.json({code:'method_not_allowed'},{status:405,headers:{...headers,Allow:'POST'}});
export const GET=denied;
export const HEAD=denied;
export const OPTIONS=denied;
export const DELETE=denied;
export const PUT=denied;
export const PATCH=denied;

export async function POST(req:Request){
  try{
    const config=replyReadinessConfig();
    if(!config)return Response.json({code:'disabled'},{status:503,headers});
    // Each callback uses a scoped SDK respecting the same request deadline.
    const db=contextScopedDb(AbortSignal.any([req.signal,AbortSignal.timeout(25000)]));
    if(!db)return Response.json({code:'unavailable'},{status:503,headers});
    const guard=socialReadGuardFor(db);
    const handler=makeReadinessHandler({
      origin:config.origin,
      enabled:()=>{const current=replyReadinessConfig();return current?.owner===config.owner&&current?.origin===config.origin;},
      async owner(request:Request,signal:AbortSignal){
        signal.throwIfAborted();
        const auth=await requireControlAdmin(request,db);
        if(!auth.ok||auth.id!==config.owner)return null;
        const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._~-]{20,8192})$/i)?.[1];
        if(!token)return null;
        const {data,error}=await db.auth.getClaims(token);signal.throwIfAborted();
        const c=data?.claims;
        if(error||c?.sub!==auth.id||typeof c.exp!=='number'||c.exp*1000<=Date.now()||!uuid(c.session_id))return null;
        // A signed current JWT can remain valid until expiry after logout. Read-only metadata only.
        // Do not reuse this as an active-session assertion for future provider writes.
        return {id:auth.id,session:c.session_id};
      },
      async binding(id:string,owner:{id:string;session:string},signal:AbortSignal){
        signal.throwIfAborted();
        const {data:capabilities,error:capError}=await db.rpc('social_agent_verified');
        if(capError||!Array.isArray(capabilities)||!capabilities.includes('igMedia')||!capabilities.includes('igComments'))return null;
        const {data,error}=await db.from('community_proposals').select(CONTEXT_ROW_SELECT)
          .eq('id',id).eq('account',reviewedSocialRead.igId).eq('kind','reply').limit(2);
        signal.throwIfAborted();
        if(error||!Array.isArray(data)||data.length!==1)return null;
        const row=data[0],bound=contextBinding(row,owner.id,id);
        if(!bound||row.kind!=='reply')return null;
        // Existing successful Control publishing route records exact external_post_id and format.
        // No caption/asset/user information requested; exact own media is verified separately before comment.
        const {data:published,error:publishedError}=await db.from('social_variants')
          .select('id,platform,format,status,external_post_id,published_at')
          .eq('external_post_id',bound.media).limit(2);
        signal.throwIfAborted();
        if(publishedError||!Array.isArray(published)||published.length!==1)return null;
        const v=published[0];
        if(!uuid(v.id)||v.platform!=='instagram'||!['feed_post','carousel'].includes(v.format)||v.status!=='published'||v.external_post_id!==bound.media||typeof v.published_at!=='string')return null;
        const at=Date.parse(v.published_at);
        if(!Number.isFinite(at)||at>Date.now())return null;
        return {id,account:row.account,media:bound.media,target:bound.target,digest:bound.digest,stable:sha(JSON.stringify([bound.stable,v.id,v.platform,v.status,v.format,v.external_post_id,v.published_at])),expires:bound.expires,
          publication:{count:1,platform:v.platform,format:v.format,status:v.status,external_post_id:v.external_post_id,at}};
      },
      async dedicatedCredential(signal:AbortSignal){signal.throwIfAborted();return process.env.META_IG_COMMENT_REPLY_TOKEN??'';},
      async reserve(signal:AbortSignal){signal.throwIfAborted();return guard.claimBudget(reviewedSocialRead.pageId);},
      async cooldown(ms:number,signal:AbortSignal){signal.throwIfAborted();await guard.cooldown(reviewedSocialRead.pageId,ms);},
      transport:fetch,
    });
    return await handler(req);
  }catch{return Response.json({code:'unavailable'},{status:503,headers});}
}

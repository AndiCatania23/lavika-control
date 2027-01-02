import {supportsIgTags,validIgTags} from '@/lib/social/instagram-tags';
import {readyScheduledAssets} from '@/lib/social/schedule-assets';
import {scheduleReadiness} from '@/lib/social/schedule-preflight';
import {NextResponse} from 'next/server';
import {supabaseServer} from '@/lib/supabaseServer';
import {authorized} from '@/lib/social/schedule-auth';
import {privateRpc,publishPrivateClaim} from '@/lib/social/private-editorial/adapter';
import {publishPreparedVariant} from '@/lib/social/scheduled-publisher';
export const maxDuration=120;
export async function POST(req:Request){
 const headers={'Cache-Control':'private, no-store'};
 const resp=(b:object,status=200)=>NextResponse.json(b,{status,headers});
 if(!authorized(process.env.SUPABASE_SERVICE_ROLE_KEY,req.headers.get('x-schedule-time'),req.headers.get('x-schedule-nonce'),req.headers.get('x-schedule-signature')))return resp({error:'Accesso negato'},401);
 if(!supabaseServer||process.env.SOCIAL_SCHEDULE_ENABLED!=='true')return resp({error:'Sospeso'},503);
 const db=supabaseServer;
 const nonce=await db.from('social_schedule_worker_nonce_v1').insert({id:req.headers.get('x-schedule-nonce')});
 if(nonce.error)return resp({error:'Richiesta già ricevuta o non verificabile'},409);
 await db.from('social_schedule_worker_nonce_v1').delete().lt('at',new Date(Date.now()-600000).toISOString());
 // A single item per tick, never automatically retry.
 // Restore an honest UI after a terminated invocation, never retry a claim.
 const stale=await db.from('social_schedule_v1').select('variant_id').eq('state','claimed').lt('claimed_at',new Date(Date.now()-600000).toISOString()).limit(10);
 if(stale.error)return resp({error:'Coda non disponibile'},503);
 for(const q of stale.data??[]){
  await db.from('social_variants').update({status:'failed',error:'Esito da riconciliare: non ritentare automaticamente',updated_at:new Date().toISOString()}).eq('id',q.variant_id).eq('status','publishing');
  await db.from('social_schedule_v1').update({state:'uncertain'}).eq('variant_id',q.variant_id).eq('state','claimed');
 }
 const due=await db.rpc('social_schedule_due_v3');
 if(due.error)return resp({error:'Coda non disponibile'},503);
 if(!due.data?.length)return resp({ok:true,state:'idle'});
 const claims:{id:string;data:any}[]=[];
 for(const q of due.data as {variant_id:string}[]){
   const claim=await db.rpc('social_schedule_claim_v3',{p_variant:q.variant_id});
   if(!claim.error&&claim.data)claims.push({id:q.variant_id,data:claim.data});
   if(claims.length===2)break;
 }
 if(!claims.length)return resp({ok:true,state:'waiting-or-blocked'});
 const ready=await scheduleReadiness();
 const results=await Promise.all(claims.map(async({id,data})=>{
 const {variant,privateClaim,igUserTags}=data;
 try {
   if(!Object.prototype.hasOwnProperty.call(data,'igUserTags')||(igUserTags!==null&&(!validIgTags(igUserTags,variant.format)||!supportsIgTags(variant.platform,variant.format))))throw Error('invalid claimed Instagram tags');
   const tags=igUserTags===null?undefined:igUserTags;
   if(!['instagram','facebook'].includes(variant.platform)||!ready[variant.platform as 'instagram'|'facebook']||(privateClaim&&!ready.privateReady))throw Error('channel unavailable');
   if(!privateClaim&&!readyScheduledAssets(variant))throw Error('asset unavailable');
   const result=privateClaim?await publishPrivateClaim(privateClaim,true,tags):await publishPreparedVariant(new Request('https://lavikacontrol.vercel.app/api/social/schedule-worker'),variant,tags);
   if(!result.id)throw Error('missing external id');
   if(privateClaim){if(await privateRpc('private_editorial_finish',{p_variant:id,p_digest:privateClaim.digest,p_external_id:result.id,p_permalink:result.permalink??null,p_success:true})!==true)throw Error('finish failed')}
   else {
    const final=await db.from('social_variants').update({status:'published',external_post_id:result.id,external_post_url:result.permalink??null,published_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',id).eq('status','publishing').select('id').maybeSingle();
    if(final.error||!final.data)throw Error('finish failed');
   }
   const done=await db.from('social_schedule_v1').update({state:'published'}).eq('variant_id',id).eq('state','claimed').select('variant_id').maybeSingle();
   if(done.error||!done.data)return 'uncertain';
   return 'published';
 }catch{
   if(privateClaim)try{await privateRpc('private_editorial_finish',{p_variant:id,p_digest:privateClaim.digest,p_external_id:null,p_permalink:null,p_success:false})}catch{}
   await db.from('social_variants').update({status:'failed',error:'Esito da riconciliare: non ritentare automaticamente',updated_at:new Date().toISOString()}).eq('id',id).eq('status','publishing');
   await db.from('social_schedule_v1').update({state:'uncertain'}).eq('variant_id',id).eq('state','claimed');
   return 'uncertain';
 }
 }));
 return results.every(r=>r==='published')?resp({ok:true,state:'published',count:results.length}):resp({error:'Esito da riconciliare'},502);
}

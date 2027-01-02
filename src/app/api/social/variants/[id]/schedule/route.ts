import {supportsIgTags,validIgTags} from '@/lib/social/instagram-tags';
import {readyScheduledAssets} from '@/lib/social/schedule-assets';
import {scheduleReadiness} from '@/lib/social/schedule-preflight';
import {NextResponse} from 'next/server';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import {supabaseServer} from '@/lib/supabaseServer';
import {romeInstant} from '@/lib/pillSchedule';
import {uuid,isPrivateRecipe,reviewCurrent} from '@/lib/social/private-editorial/core';
import {immediateDue,immediateRequest,immediateVariant,publishedPill,approvedRevisionRights} from '@/lib/social/schedule-immediate';
import {PRIVATE_MODE} from '@/lib/social/private-editorial/adapter';

export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
 const headers={'Cache-Control':'private, no-store'};
 const err=(error:string,status:number)=>NextResponse.json({error},{status,headers});
 const auth=await requireControlAdmin(req);if(!auth.ok)return err(auth.code,auth.status);
 if(!supabaseServer||process.env.SOCIAL_SCHEDULE_ENABLED!=='true')return err('Programmazione non disponibile',503);
 const {id}=await params; if(!uuid(id))return err('ID non valido',400);
 const b=await req.json().catch(()=>null);
 if(!b||b.confirmed!==true||typeof b.expected!=='string'||!Number.isFinite(Date.parse(b.expected))||typeof b.cancel!=='boolean')return err('Conferma esplicita necessaria',400);
 const immediate=b.immediate===true;
 const hasTags=b.igUserTags!==undefined;
 if(hasTags&&(!validIgTags(b.igUserTags,'story')||b.cancel))return err('Lista tag Instagram non valida',400);
 if(b.immediate!==undefined&&b.immediate!==false&&!immediateRequest(b))return err('Conferma esplicita, diritti e canale richiesti',400);
 let due=b.cancel||immediate?null:typeof b.local==='string'?romeInstant(b.local):null;
 if(!b.cancel&&!immediate&&(!due||Date.parse(due)<=Date.now()+30000||(b.rightsConfirmed!==true&&b.reuseApprovedRights!==true)))return err('Data futura (ora di Roma) e diritti confermati richiesti',400);
 const {data:v,error}=await supabaseServer.from('social_variants').select('*').eq('id',id).maybeSingle();
 if(error||!v)return err('Variante non disponibile',409);
 if(hasTags&&(!supportsIgTags(v.platform,v.format)||!validIgTags(b.igUserTags,v.format)))return err('Tag non disponibili su questo canale e formato',400);
 if(immediate&&!immediateVariant(v,b.channel,hasTags))return err('Variante non disponibile per pubblicazione subito. Ricarica e verifica.',409);
 const {status:ignoredStatus,scheduled_at:ignoredSchedule,error:ignoredError,updated_at:ignoredUpdated,published_at:ignoredPublished,external_post_id:ignoredId,external_post_url:ignoredUrl,...snapshot}=v;
 const privateDeck=isPrivateRecipe(v);let source=null;
 let rights=b.rightsConfirmed===true;
 if(!b.cancel&&b.reuseApprovedRights===true){
   if(!privateDeck)return err('Conferma esplicita dei diritti necessaria',400);
   const [draft,deck]=await Promise.all([
     supabaseServer.from('social_drafts').select('status,requires_approval,approved_at').eq('id',v.draft_id).maybeSingle(),
     supabaseServer.from('social_private_decks').select('rights_confirmed,approved_digest').eq('draft_id',v.draft_id).maybeSingle(),
   ]);
   if(draft.error||deck.error||!approvedRevisionRights(draft.data,deck.data,b.digest))return err('Approvazione dei diritti non più valida per questa revisione. Ricarica e verifica.',409);
   rights=true; // attestazione persistita; la RPC ricontrolla digest e diritti sotto lock.
 }
 if(!b.cancel&&privateDeck){
   if(!PRIVATE_MODE()||typeof b.digest!=='string')return err('Revisione privata non confermata',409);
   if(v.asset_meta?.atlasReview===true){
    const d=await supabaseServer.from('social_drafts').select('source_id').eq('id',v.draft_id).maybeSingle();
    const p=await supabaseServer.from('pills').select('title,content,image_url,source_attribution,status,is_published,published_at').eq('id',d.data?.source_id??'').maybeSingle();
    const vs=await supabaseServer.from('social_variants').select('asset_meta').eq('draft_id',v.draft_id);
    if(d.error||p.error||vs.error||!p.data||!reviewCurrent(vs.data??[],p.data))return err('Pill modificata o ritirata. Verifica la nuova versione.',409);
    if(immediate&&!publishedPill(p.data))return err('La Pill non è ancora pubblicata. Puoi programmarla invece.',409);
    source=['title','content','image_url','source_attribution'].map(k=>(p.data as Record<string,unknown>)[k]??null);
   }
 }
 if(!b.cancel){if(!privateDeck&&!readyScheduledAssets(v))return err('Asset non disponibile su dominio media autorizzato',409);const readiness=await scheduleReadiness();
  if(!['instagram','facebook'].includes(v.platform)||!readiness[v.platform as 'instagram'|'facebook']||(privateDeck&&!readiness.privateReady))return err('Canale social non pronto: verifica connessione e diritti di pubblicazione.',409);
 }
 // Calcolo all'ultimo per mantenere il margine SQL di 30 secondi.
 if(immediate)due=immediateDue();
 const r=await supabaseServer.rpc(hasTags?'social_schedule_set_v3':'social_schedule_set_v1',{p_variant:id,p_admin:auth.id,p_due:due,p_expected:b.expected,p_snapshot:snapshot,p_source:source,p_digest:!b.cancel&&privateDeck?b.digest:null,p_cancel:b.cancel,p_rights:rights,...(hasTags?{p_tags:b.igUserTags}:{})});
 if(r.error)return err('Programmazione non disponibile',503);
 return r.data===true?NextResponse.json(immediate?{ok:true,queued:true,dueAt:due}:{ok:true},{headers}):err('Versione, approvazione o stato cambiato. Ricarica e verifica.',409);
}

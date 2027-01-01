import { publishPreparedVariant } from '@/lib/social/scheduled-publisher';
import {isPrivateRecipe,type PrivateClaim} from '@/lib/social/private-editorial/core';
import {PRIVATE_PUBLISH,privateRpc,publishPrivateClaim} from '@/lib/social/private-editorial/adapter';
import {requireControlAdmin} from '@/lib/meta/control-admin';
import { editorialGuard } from '@/lib/social/editorialGuard';
import { NextResponse } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';
import {
  publishFbPhotoPost, publishIgPhotoPost,
  publishIgStoryPhoto, publishIgStoryVideo,
  publishFbStoryPhoto, publishFbStoryVideo,
  publishIgCarouselPost, publishFbCarouselPost,
} from '@/lib/meta/publisher';
import { MetaApiError } from '@/lib/meta/client';
import { rewriteToPublicBase, MEDIA_PUBLIC_BASE_URL } from '@/lib/r2MediaClient';
import { canPublishApprovedDraft } from '@/lib/social/approval';

/**
 * POST /api/social/variants/[id]/publish
 *
 * Pubblica IMMEDIATAMENTE una variant sul suo platform target.
 * Solo per asset image al momento (Reel video arriverà col Remotion).
 *
 * Flow:
 *  1. Read variant
 *  2. Validate: asset_url presente, status='asset_ready' OR 'scheduled' OR 'failed' (retry)
 *  3. Update status='publishing'
 *  4. Call appropriate Meta publisher
 *  5. Update status='published' + external_post_id + external_post_url + published_at
 *  6. On error: status='failed' + error message
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const routeAuth=await requireControlAdmin(req);if(!routeAuth.ok)return NextResponse.json({error:routeAuth.code},{status:routeAuth.status,headers:{'Cache-Control':'private, no-store'}});
  if (!supabaseServer) return NextResponse.json({ error: 'Supabase not configured' }, { status: 503 });
  const { id } = await params;
  const denied = await editorialGuard(req, 'id', id);
  if (denied) return denied;

  const { data: variant, error: vErr } = await supabaseServer
    .from('social_variants')
    .select('*')
    .eq('id', id)
    .single();

  if (vErr || !variant) return NextResponse.json({ error: `Variant non trovata: ${id}` }, { status: 404 });

  if(variant.asset_meta?.atlasReview===true)return NextResponse.json({error:'Bozza ATLAS riservata alla revisione.'},{status:409});
  if(isPrivateRecipe(variant)){
    if(variant.status==='scheduled')return NextResponse.json({error:'Annulla prima la programmazione'},{status:409});
    const auth=await requireControlAdmin(req);if(!auth.ok)return NextResponse.json({error:auth.code},{status:auth.status});
    const body=await req.json().catch(()=>null) as {confirmed?:boolean}|null;
    if(body?.confirmed!==true)return NextResponse.json({error:'Conferma pubblicazione esplicita'},{status:409});
    if(!PRIVATE_PUBLISH())return NextResponse.json({error:'Pubblicazione privata non abilitata'},{status:503});
    let claim:PrivateClaim|null=null;
    try{claim=await privateRpc('private_editorial_claim',{p_variant:id,p_admin:auth.id,p_confirm:true}) as PrivateClaim|null;
      if(!claim)return NextResponse.json({error:'Revisione non valida o pubblicazione già iniziata'},{status:409});
      const result=await publishPrivateClaim(claim);
      if(await privateRpc('private_editorial_finish',{p_variant:id,p_digest:claim.digest,p_external_id:result.id,p_permalink:result.permalink??null,p_success:true})!==true)throw Error('Esito non registrato');
      return NextResponse.json({ok:true});
    }catch{if(claim)try{await privateRpc('private_editorial_finish',{p_variant:id,p_digest:claim.digest,p_external_id:null,p_permalink:null,p_success:false});}catch{/* no retry, ledger persists */}
      return NextResponse.json({error:'Esito da riconciliare: non ritentare automaticamente'},{status:502});}
  }
  const { data: draft, error: draftError } = await supabaseServer
    .from('social_drafts')
    .select('requires_approval, approved_at, status')
    .eq('id', variant.draft_id)
    .single();
  if (draftError || !draft) return NextResponse.json({ error: 'Pacchetto padre non trovato' }, { status: 409 });
  if (!canPublishApprovedDraft(draft)) {
    return NextResponse.json({ error: 'Approva il pacchetto prima di pubblicare.' }, { status: 409 });
  }
  // Carousel usa asset_urls[] (>=2 slide). Altri format usano asset_url singolo.
  const isCarousel = variant.format === 'carousel';
  if (isCarousel) {
    if (!Array.isArray(variant.asset_urls) || variant.asset_urls.length < 2) {
      return NextResponse.json({ error: 'asset_urls mancanti o <2 slide — carousel non ancora generato' }, { status: 400 });
    }
  } else if (!variant.asset_url) {
    return NextResponse.json({ error: 'asset_url mancante — asset non ancora generato' }, { status: 400 });
  }

  const allowedStatus = ['asset_ready', 'failed'];
  if(variant.scheduled_at && variant.status==='failed')return NextResponse.json({error:'Esito programmato da riconciliare'}, {status:409});
  if (!allowedStatus.includes(variant.status)) {
    return NextResponse.json({ error: `Status corrente '${variant.status}' non permette la pubblicazione` }, { status: 400 });
  }

  // Mark publishing
  const claimed = await supabaseServer.from('social_variants').update({
    status: 'publishing',
    error: null,
    updated_at: new Date().toISOString(),
  }).eq('id', id).eq('status', variant.status).eq('updated_at',variant.updated_at).select('id').maybeSingle();
  if(claimed.error||!claimed.data)return NextResponse.json({error:'Variante modificata o pubblicazione già iniziata'},{status:409});

  try {
    const result = await publishPreparedVariant(req,variant);
    const { data: updated } = await supabaseServer
      .from('social_variants')
      .update({
        status: 'published',
        external_post_id: result.id,
        external_post_url: result.permalink ?? null,
        published_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select('*')
      .single();

    return NextResponse.json({ ok: true, variant: updated });
  } catch (err) {
    const errMsg = err instanceof MetaApiError ? err.message
      : err instanceof Error ? err.message : 'Errore sconosciuto';
    await supabaseServer.from('social_variants').update({
      status: 'failed',
      error: errMsg,
      updated_at: new Date().toISOString(),
    }).eq('id', id);
    return NextResponse.json({ ok: false, error: errMsg }, { status: 502 });
  }
}
